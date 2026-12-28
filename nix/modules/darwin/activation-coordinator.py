"""Serialize the checked system switch, generation record and boot job."""
import argparse
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import plistlib
import re
import stat
import subprocess
import sys
import tempfile
import uuid

LABEL = "org.nixos.activate-system"
BOOT_ARGUMENT = "/bin/wait4path /nix/store && exec /var/db/dotfiles-activation/boot-controller boot"
PLIST = f"Library/LaunchDaemons/{LABEL}.plist"
LEGACY_REVISION = "de288beb23fb988d78dd3fa7b35f341fc0e695a5"
DARWIN_REVISION = "01dde221faa09bec1d8a34520c7dfba645eacb13"
RESET = re.compile(r"tccutil|SystemPolicyAppBundles|SystemPolicySysAdminFiles|\.DS_Store")
GENERATION = re.compile(r"system-(\d+)-link")
STORE_NAME = re.compile(r"[0-9a-z]{32}-darwin-system-[A-Za-z0-9.+_-]+")
PROFILE_STATE = ("profile", "generations")
ACTIVE_STATE = ("current", "etc")


class Refusal(Exception):
    pass


def require(condition, message):
    if not condition:
        raise Refusal(message)


def exists(path):
    try:
        path.lstat()
        return True
    except FileNotFoundError:
        return False


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write_file(path, content, mode=0o600):
    fd, temporary = tempfile.mkstemp(prefix=f".{path.name}-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            os.fchmod(stream.fileno(), mode)
            stream.write(content)
            stream.flush()
            if sys.platform == "darwin":
                fcntl.fcntl(stream.fileno(), fcntl.F_FULLFSYNC)
            else:
                os.fsync(stream.fileno())
        os.replace(temporary, path)
        sync_dir(path.parent)
    finally:
        Path(temporary).unlink(missing_ok=True)


def link_or_none(path):
    if not exists(path):
        return None
    require(path.is_symlink(), f"expected a symlink at {path}")
    return str(path.resolve(strict=True))


def split_once(text, separator):
    parts = text.split(separator)
    require(len(parts) == 2, "legacy activation layout differs from the fixed baseline")
    return parts


class System:
    def __init__(self, root, nix_env, nix_store):
        self.root = root
        self.nix_env = nix_env
        self.nix_store = nix_store
        self.store = root / "nix/store"
        self.profile = root / "nix/var/nix/profiles/system"
        self.current = root / "run/current-system"
        self.etc = root / "etc/static"
        self.plist = root / PLIST
        self.directory = root / "var/db/dotfiles-activation"
        self.journal = self.directory / "state"
        self.boot_controller = self.directory / "boot-controller"
        self.lease = None

    def secure(self, path, kind):
        info = path.lstat()
        expected = stat.S_ISDIR if kind == "directory" else stat.S_ISREG
        require(
            expected(info.st_mode) and info.st_uid == os.geteuid() and info.st_mode & 0o022 == 0,
            f"unsafe {kind} ownership or mode: {path}",
        )

    @contextmanager
    def locked(self):
        require(self.lease is None, "this coordinator already holds the activation lock")
        try:
            self.directory.mkdir(mode=0o700)
            sync_dir(self.directory.parent)
        except FileExistsError:
            pass
        self.secure(self.directory, "directory")
        fd = os.open(self.directory / "lock", os.O_CREAT | os.O_NOFOLLOW | os.O_RDWR, 0o600)
        try:
            self.secure(self.directory / "lock", "file")
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise Refusal("another apply, rollback or boot job holds the activation lock") from error
            self.lease = fd
            yield
        finally:
            # Do not unlock the open file description: a surviving child may hold it.
            self.lease = None
            os.close(fd)

    def check_lease(self, fd):
        lock = self.directory / "lock"
        self.secure(self.directory, "directory")
        self.secure(lock, "file")
        claimed = os.fstat(fd)
        actual = lock.stat()
        require(
            (claimed.st_dev, claimed.st_ino) == (actual.st_dev, actual.st_ino),
            "activation did not inherit the coordinator lock",
        )
        with lock.open("rb") as independent:
            try:
                fcntl.flock(independent, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                pass
            else:
                raise Refusal("activation lock was not held by the coordinator")
        # The independent open was blocked. This must be the open description
        # which holds the lock, not a different descriptor for the same inode.
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def run(self, *command, capture=False, inherit=False):
        return subprocess.run(
            command,
            env={"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LC_ALL": "C", "HOME": "/var/root"},
            pass_fds=(self.lease,) if inherit else (),
            capture_output=capture,
            text=True,
            check=False,
        )

    def boot_id(self):
        result = self.run("/usr/sbin/sysctl", "-n", "kern.bootsessionuuid", capture=True)
        require(result.returncode == 0, "could not read the macOS boot session UUID")
        return str(uuid.UUID(result.stdout.strip()))

    def read(self):
        if not exists(self.journal):
            return None
        self.secure(self.journal, "file")
        state = json.loads(self.journal.read_text())
        require(
            isinstance(state, dict) and state.keys() == {"version", "committed", "pending"}
            and state["version"] == 1 and isinstance(state["committed"], dict)
            and (state["pending"] is None or isinstance(state["pending"], dict)),
            "unrecognized activation state",
        )
        return state

    def save(self, state, pending):
        state["pending"] = pending
        write_file(self.journal, (json.dumps(state, indent=2, sort_keys=True) + "\n").encode())

    def build(self, path):
        path = Path(path)
        require(
            path.parent == self.store and STORE_NAME.fullmatch(path.name) and path.resolve(strict=True) == path,
            f"expected an exact Darwin system store path: {path}",
        )
        require((path / "systemConfig").read_text().strip() == str(path), f"not a Darwin system closure: {path}")
        require((path / "activate").is_file() and (path / "etc").is_dir(), f"incomplete Darwin build: {path}")
        return path

    def generations(self):
        generations = {}
        for entry in self.profile.parent.iterdir():
            if GENERATION.fullmatch(entry.name):
                generations[entry.name] = str(self.build(link_or_none(entry)))
        if not exists(self.profile):
            require(not generations, "system profile missing but generation links still exist")
            return None, generations
        require(self.profile.is_symlink(), f"system profile is not a symlink: {self.profile}")
        direct = Path(os.readlink(self.profile))
        require(
            direct in (Path(direct.name), self.profile.parent / direct.name)
            and direct.name in generations,
            f"unknown system profile link: {direct}",
        )
        return direct.name, generations

    def observe(self):
        profile, generations = self.generations()
        return {
            "profile": profile, "generations": generations, "current": link_or_none(self.current),
            "etc": link_or_none(self.etc),
        }

    @staticmethod
    def selected(observed):
        return observed["generations"].get(observed["profile"])

    def consistent(self, observed, target, allow_missing_current=False):
        if target is None:
            return all(observed[key] is None for key in ACTIVE_STATE)
        return (
            observed["etc"] == str((Path(target) / "etc").resolve(strict=True))
            and (observed["current"] == target or (allow_missing_current and observed["current"] is None))
        )

    def legacy(self, build):
        version = json.loads((build / "darwin-version.json").read_text())
        require(
            version.get("configurationRevision") == LEGACY_REVISION and version.get("darwinRevision") == DARWIN_REVISION,
            f"uncoordinated generation {build} is outside the supported PR #100 migration baseline",
        )

    def guarded(self, build):
        return (build / "activation-coordinator").is_symlink()

    def activate(self, build, mode):
        if self.guarded(build):
            return self.run(str(build / "activate"), f"--dotfiles-{mode}", str(self.lease), inherit=True).returncode
        self.legacy(build)
        script = self.legacy_script(build, mode)
        with tempfile.NamedTemporaryFile(dir=self.directory) as staged:
            staged.write(script.encode())
            staged.flush()
            os.chmod(staged.name, 0o700)
            return self.run(staged.name, inherit=True).returncode

    def legacy_script(self, build, mode):
        """Adapt exactly the old generated boundaries while keeping all checks."""
        activation = (build / "activate").read_text()
        require(not RESET.search(activation), f"old activation has a forbidden reset or probe: {build}")
        early_exit = (
            'if [[ "${checkActivation:-0}" -eq 1 ]]; then\n'
            '  echo "ok" >&2\n  exit 0\nfi\n'
        )
        if mode == "boot":
            arguments = plistlib.loads((build / PLIST).read_bytes())["ProgramArguments"]
            require(arguments[:2] == ["/bin/sh", "-c"] and len(arguments) == 3, "unknown legacy boot job arguments")
            command = re.fullmatch(r"/bin/wait4path /nix/store && exec (/nix/store/[\w.+-]+-activate-system-start)", arguments[2])
            require(command is not None, "unknown legacy boot job executable")
            boot = (self.store / Path(command[1]).name).read_text()
            require(not RESET.search(boot), "old boot script has a forbidden reset or probe")
            marker = 'systemConfig=$(cat /nix/var/nix/profiles/system/systemConfig)\n'
            prologue, rest = split_once(boot, marker)
            published = '  ln -sfn /run/current-system /nix/var/nix/gcroots/current-system\nfi\n'
            old_publication = (
                "\n# Make this configuration the current configuration.\n"
                "# The readlink is there to ensure that when $systemConfig = /system\n"
                "# (which is a symlink to the store), /run/current-system is still\n"
                "# used as a garbage collection root.\n"
                "ln -sfn $(cat /nix/var/nix/profiles/system/systemConfig) /run/current-system\n\n"
                "# Prevent the current configuration from being garbage-collected.\n"
                "if [[ -d /nix/var/nix/gcroots ]]; then\n" + published
            )
            require(rest.startswith(old_publication), "unknown legacy boot publication layout")
            safe_boot = rest.removeprefix(old_publication)

            return (
                prologue + f"systemConfig={build}\n" + safe_boot
                + '\nln -sfn "$systemConfig" /run/current-system\n'
                + 'if [[ -d /nix/var/nix/gcroots ]]; then\n' + published
            )

        header = '  exit 2\nfi\n'
        prologue, rest = activation.split(header, 1)
        require("error: `activate` must be run as root" in prologue, "unknown legacy root check")
        check_start = re.search(r"(?m)^/nix/store/[a-z0-9]+-check-app-management '/Applications/Nix Apps'$", rest)
        require(check_start is not None, "legacy activation lacks the App Management write check")
        pre_activation = rest[:check_start.start()]
        checks, remainder = split_once(rest[check_start.start():], early_exit)
        require("ensurePerms()" in checks, "legacy activation lacks the Directory Services write check")
        prologue += header
        if mode == "check":
            return prologue + checks
        installed = f"/{PLIST}"
        job = re.compile(
            rf"(?ms)^if ! diff '/nix/store/\w+-launchd{re.escape(installed)}' "
            rf"'{re.escape(installed)}' &> /dev/null; then\n.*?"
            rf"^  launchctl load -w '{re.escape(installed)}'\nfi\n"
        )
        remainder, count = job.subn("", remainder)
        require(count == 1 and installed not in remainder, "unknown legacy target job layout")
        return prologue + checks + pre_activation + remainder

    def pin(self, name, build):
        path = self.directory / name
        if link_or_none(path) != str(build):
            result = self.run(
                self.nix_store, "--add-root", str(path.parent.resolve(strict=True) / path.name),
                "--realise", str(build), inherit=True,
            )
            require(result.returncode == 0 and link_or_none(path) == str(build), f"could not retain {build}")
            sync_dir(self.directory)

    def plist_kind(self, build):
        path = build / PLIST
        plist = plistlib.loads(path.read_bytes())
        return plist == {
            "Label": LABEL,
            "RunAtLoad": True,
            "StandardErrorPath": "/var/db/dotfiles-activation/boot.log",
            "ProgramArguments": ["/bin/sh", "-c", BOOT_ARGUMENT],
        }

    def installed(self, build):
        if not exists(self.plist):
            return False
        self.secure(self.plist, "file")
        return self.plist.read_bytes() == (build / PLIST).read_bytes()

    def set_boot_controller(self, build):
        require(self.guarded(build) and self.plist_kind(build), f"unrecognized guarded job in {build}")
        # Keep the previous guard pinned until the controller pointer is replaced.
        self.pin("guard-next", build)
        temporary = self.directory / ".boot-controller.new"
        if exists(temporary):
            require(temporary.is_symlink(), f"unexpected file: {temporary}")
            temporary.unlink()
        temporary.symlink_to(build / "activation-coordinator")
        os.replace(temporary, self.boot_controller)
        sync_dir(self.directory)
        self.pin("guard", build)
        (self.directory / "guard-next").unlink(missing_ok=True)
        sync_dir(self.directory)

    def require_guard(self, build):
        require(build is not None, "no guarded activate-system job has been enrolled")
        build = self.build(build)
        require(
            self.guarded(build) and self.plist_kind(build) and self.installed(build)
            and link_or_none(self.directory / "guard") == str(build)
            and link_or_none(self.boot_controller) == str((build / "activation-coordinator").resolve(strict=True)),
            "activate-system differs from the enrolled guarded job; stop and inspect the launchd configuration",
        )

    def show(self, state):
        print(json.dumps({"state": state}, indent=2, sort_keys=True))
        print(json.dumps({"boot": self.boot_id(), "observed": self.observe()}, indent=2, sort_keys=True))

    def ready(self, state):
        require(state is not None, "legacy or uninitialized activate-system; see the migration instructions")
        pending = state["pending"]
        require(
            pending is None,
            f"pending activation {pending.get('phase')} for {pending.get('target')}; see activation status and recovery instructions"
            if pending is not None else "",
        )
        observed = self.observe()
        committed = state["committed"]
        require(
            self.selected(observed) == committed["target"] and observed["profile"] == committed["profile"]
            and observed["generations"] == committed["generations"],
            f"system profile differs from committed generation {committed['profile']} ({committed['target']})",
        )
        return committed, observed

    def prepare_migration(self, state, path):
        require(state is None, "activation state already exists; inspect it before migration")
        guard = self.build(path)
        require(self.guarded(guard) and self.plist_kind(guard), "provide the checked guarded build")
        observed = self.observe()
        target = self.selected(observed)
        require(target is not None and self.consistent(observed, target), "migration requires a coherent running system")
        old = self.build(target)
        self.legacy(old)
        self.legacy_script(old, "boot")
        require(self.installed(old), "installed legacy plist does not match the fixed running generation")
        require(self.activate(guard, "check") == 0, "the guarded build failed migration preflight")
        state = {"version": 1, "committed": {}, "pending": None}
        self.pin("prior", old)
        self.set_boot_controller(guard)
        # Separate migration from activation. No old job is stopped or waited on
        # here. A clean boot is required before any profile or runtime writes.
        self.save(state, {"phase": "MIGRATING", "boot": self.boot_id(), "old": observed,
                          "target": target, "guard": str(guard)})
        write_file(self.plist, (guard / PLIST).read_bytes(), mode=0o644)
        print("Guarded plist staged. Reboot, then explicitly finish migration before applying a generation.")

    def finish_migration(self, state, acknowledged):
        pending = state and state["pending"]
        require(pending is not None and pending["phase"] == "MIGRATING", "there is no staged migration")
        require(acknowledged, "confirm the boot and legacy-job checks in the migration instructions")
        boot = self.boot_id()
        require(boot != pending["boot"], "legacy activate-system may still be running; a new boot is required")
        self.require_guard(pending["guard"])
        require(self.guarded_job_registered(), "could not confirm the guarded job is registered on the new boot")
        observed = self.observe()
        require(
            all(observed[key] == pending["old"][key] for key in PROFILE_STATE)
            and self.consistent(observed, pending["target"], allow_missing_current=True),
            "legacy profile, generation links or etc changed while migrating",
        )
        old = self.build(pending["target"])
        status = self.activate(old, "check")
        require(status == 0, f"migration checks exited {status} for {old}")
        self.save(state, {**pending, "phase": "BOOTING", "boot": boot})
        status = self.activate(old, "boot")
        require(status == 0 and self.consistent(self.observe(), str(old)), f"migration boot failed for {old}; inspect partial changes")
        self.commit(state, self.observe(), pending["guard"], boot)

    def commit(self, state, observed, guard, boot):
        known = state["committed"].get("known", {}).copy()
        known[observed["profile"]] = self.selected(observed)
        state["committed"] = {
            "target": self.selected(observed), "profile": observed["profile"], "guard": guard, "boot": boot,
            "generations": observed["generations"], "known": known,
        }
        self.save(state, None)
        for name in ("prior", "target"):
            (self.directory / name).unlink(missing_ok=True)
        sync_dir(self.directory)

    def boot(self, state):
        committed, observed = self.ready(state)
        target = self.selected(observed)
        self.require_guard(committed["guard"])
        boot = self.boot_id()
        require(
            self.consistent(observed, target, allow_missing_current=boot != committed["boot"]),
            f"current-system or /etc/static differs from committed boot target {target}",
        )
        if boot == committed["boot"]:
            return
        pending = {"phase": "BOOTING", "target": target, "old": observed, "boot": boot, "guard": committed["guard"]}
        status = self.activate(self.build(target), "check")
        require(status == 0, f"boot checks exited {status} for {target}")
        self.save(state, pending)
        status = self.activate(self.build(target), "boot")
        checked = self.observe()
        require(
            status == 0 and self.consistent(checked, target) and checked["profile"] == observed["profile"],
            f"boot activation failed or changed profile for {target}; inspect partial changes",
        )
        self.commit(state, checked, committed["guard"], boot)

    def switch(self, state, path=None):
        initial = state is None and path is not None
        if initial:
            old = self.observe()
            require(
                self.selected(old) is None and self.consistent(old, None) and not exists(self.plist)
                and not exists(self.boot_controller) and not exists(self.directory / "guard"),
                "legacy activate-system may still write; migrate the known good generation first",
            )
            # An absent plist alone is not proof that a pre-existing job is unloaded.
            require(self.job_absent(), "cannot verify that activate-system is absent; stop before first activation")
            state = {"version": 1, "committed": {}, "pending": None}
            guard = None
        else:
            committed, old = self.ready(state)
            guard = committed["guard"]
            self.require_guard(guard)
            require(self.guarded_job_registered(), "activate-system is not confirmed as the registered guarded job")
            require(committed["boot"] == self.boot_id(), "the guarded boot job has not completed for this boot")
            require(self.consistent(old, self.selected(old)), "current-system or /etc/static disagrees with system profile")

        desired = None
        if path is None:
            index = int(GENERATION.fullmatch(old["profile"])[1])
            earlier = [
                name for name, path in committed["known"].items()
                if old["generations"].get(name) == path and int(GENERATION.fullmatch(name)[1]) < index
            ]
            require(earlier, "no earlier confirmed system generation")
            desired = max(earlier, key=lambda name: int(GENERATION.fullmatch(name)[1]))
            path = old["generations"][desired]
        target = self.build(path)
        if self.guarded(target):
            require(self.plist_kind(target), "unexpected activate-system job; review the pinned job")
            if guard is not None:
                require(self.installed(target), "guarded job definition changed; requires a reviewed migration")
        else:
            require(desired is not None, "a checked guarded build is required for apply")
            self.legacy(target)
            # Validate both old entry points before running either.
            self.legacy_script(target, "boot")
        status = self.activate(target, "check")
        require(status == 0, f"preflight checks exited {status} for {target}; no generation was changed")
        if self.selected(old) is not None:
            self.pin("prior", self.build(self.selected(old)))
        self.pin("target", target)
        pending = {"phase": "ACTIVATING", "boot": self.boot_id(), "target": str(target),
                   "old": old, "desired": desired, "guard": guard or str(target)}
        self.save(state, pending)
        status = self.activate(target, "apply")
        require(
            status == 0, f"activate exited {status} for {target}; profile was not recorded, inspect partial changes",
        )
        observed = self.observe()
        require(self.consistent(observed, str(target)), f"activate exited 0 but current-system or /etc/static is wrong for {target}")
        require(all(observed[key] == old[key] for key in PROFILE_STATE), "the system profile changed during activate")
        self.save(state, {**pending, "phase": "ACTIVATED", "activate_exit": 0})
        self.record(state)

    def record(self, state):
        pending = state["pending"]
        target = pending["target"]
        before = self.observe()
        desired = pending.get("desired") or pending.get("reusable")
        self.save(state, {**pending, "phase": "RECORDING", "before_record": before})
        action = ("--switch-generation", GENERATION.fullmatch(desired)[1]) if desired else ("--set", target)
        try:
            status = self.run(self.nix_env, "-p", str(self.profile), *action, inherit=True).returncode
        except OSError as error:
            print(f"[fail] could not start profile recording: {error}", file=sys.stderr)
            status = 126
        try:
            after = self.observe()
            sync_dir(self.profile.parent)
        except (OSError, Refusal) as error:
            print(f"[fail] could not verify profile recording: {error}", file=sys.stderr)
            self.record_diagnostic(target, status)
        new = set(after["generations"]) - set(before["generations"])
        candidate = next(iter(new)) if len(new) == 1 else None
        unchanged = all(after["generations"].get(link) == path for link, path in before["generations"].items())
        valid_new = candidate is not None and after["generations"][candidate] == target
        same = after["profile"] == before["profile"]
        expected = desired or (candidate if valid_new else before["profile"])
        valid_record = (
            unchanged and (not new or (valid_new and desired is None))
            and after["profile"] == expected and self.selected(after) == target
        )
        if valid_record and self.consistent(after, target):
            self.save(state, {**pending, "phase": "DAEMON_PENDING", "recorded": after})
            if status == 0:
                self.finalize(state)
                return
        elif same and unchanged and (not new or (valid_new and desired is None)) and self.consistent(after, target):
            self.save(state, {**pending, "phase": "RECORD_FAILED", "after_record": after, "reusable": candidate or desired})
        self.record_diagnostic(target, status)

    def record_diagnostic(self, target, status):
        raise Refusal(
            "activate exited 0 and updated /run/current-system; only recording the system profile failed "
            f"or needs verification (exit {status}).\n"
            f"Activated build (passed checks): {target}\n"
            "Inspect the activation state, /run/current-system, /etc/static, /nix/var/nix/profiles/system "
            "and /nix/var/nix/profiles/system-*-link. List generations with:\n"
            "  nix-env -p /nix/var/nix/profiles/system --list-generations\n"
            "Resolve the recording error. Confirm the same boot, no concurrent apply, rollback, or newer generation, "
            "that /run/current-system still resolves to that build, and that the expected settings and services are active.\n"
            "If the profile already points to that build, verify its generation before recording again.\n"
            "Rerunning just apply runs activation steps again and may repeat their effects; see the phase-specific recovery instructions."
        )

    def guarded_job_registered(self):
        result = self.run("/bin/launchctl", "print", f"system/{LABEL}", capture=True)
        # This is an additional, conservative check. An unknown print format
        # stops the switch instead of treating an unknown job as guarded.
        if result.returncode != 0:
            return False
        lines = [line.strip() for line in result.stdout.splitlines()]
        try:
            arguments = lines.index("arguments = {")
        except ValueError:
            return False
        return (
            f"path = /{PLIST}" in lines
            and lines[arguments + 1:arguments + 5] == ["/bin/sh", "-c", BOOT_ARGUMENT, "}"]
        )

    def job_absent(self):
        # Only used to distinguish a truly fresh installation from missing disk
        # state over a still-registered daemon. Machine-readable boot safety does
        # not depend on parsing launchctl's diagnostic output.
        result = self.run("/bin/launchctl", "print", f"system/{LABEL}", capture=True)
        domain = self.run("/bin/launchctl", "print", "system", capture=True)
        return (
            result.returncode != 0 and domain.returncode == 0
            and "Could not find service" in result.stderr and "services = {" in domain.stdout
            and LABEL not in domain.stdout
        )

    def finalize(self, state):
        pending = state["pending"]
        observed = self.observe()
        require(observed == pending["recorded"], "recorded generation changed before guarded job finalization")
        guard = self.build(pending["guard"])
        initial = not state["committed"]
        if initial:
            if not self.installed(guard):
                require(not exists(self.plist) and self.job_absent(), "unknown activate-system job; refusing to replace it")
                self.set_boot_controller(guard)
                write_file(self.plist, (guard / PLIST).read_bytes(), mode=0o644)
            self.require_guard(guard)
            if not self.guarded_job_registered():
                require(self.job_absent(), "record succeeded; launchd still has an unknown activate-system job")
                status = self.run("/bin/launchctl", "bootstrap", "system", str(self.plist)).returncode
                require(status == 0, f"record succeeded; activate-system registration exited {status}")
            require(self.guarded_job_registered(), "record succeeded; could not confirm guarded activate-system registration")
        else:
            old_guard = self.build(state["committed"]["guard"])
            # A prior finalization may have been interrupted between the two
            # pointer writes. Accept only those two exact, guarded versions.
            require(
                self.installed(guard) and self.installed(old_guard)
                and link_or_none(self.directory / "guard") in (str(guard), str(old_guard))
                and link_or_none(self.boot_controller) in (
                    str((guard / "activation-coordinator").resolve(strict=True)),
                    str((old_guard / "activation-coordinator").resolve(strict=True)),
                ),
                "activate-system no longer matches either expected guarded entry point",
            )
            if str(guard) != str(old_guard):
                self.set_boot_controller(guard)
            self.require_guard(guard)
            require(self.guarded_job_registered(), "record succeeded; guarded job registration cannot be confirmed")
        self.commit(state, observed, str(guard), pending["boot"])

    def recover(self, state, phase, target, acknowledged):
        pending = state and state["pending"]
        valid = {"record": ("ACTIVATED", "RECORD_FAILED"), "job": ("DAEMON_PENDING",)}
        require(pending is not None and pending["phase"] in valid[phase], "this phase does not permit limited recovery")
        require(acknowledged, "confirm the settings, services and generation history as in the recovery instructions")
        require(
            pending.get("activate_exit") == 0 and pending["boot"] == self.boot_id() and target == pending["target"],
            "recovery requires a recorded successful activation of the exact target on this boot",
        )
        observed = self.observe()
        expected = pending.get("after_record") or pending.get("recorded") or pending["old"]
        require(
            self.consistent(observed, target) and all(observed[key] == expected[key] for key in PROFILE_STATE),
            "current-system, /etc/static, profile or generation history changed; refusing limited recovery",
        )
        if phase == "record":
            if state["committed"]:
                self.require_guard(state["committed"]["guard"])
                require(self.guarded_job_registered(), "could not confirm registered guarded job before recording")
            self.record(state)
        else:
            self.finalize(state)


def main(argv):
    require(sys.platform == "darwin" and os.geteuid() == 0, "Darwin activation requires root on macOS")
    system = System(Path("/"), argv[0], argv[1])
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("apply").add_argument("target")
    commands.add_parser("rollback")
    commands.add_parser("status")
    commands.add_parser("boot")
    commands.add_parser("check-lease").add_argument("fd", type=int)
    commands.add_parser("prepare-migration").add_argument("target")
    finish = commands.add_parser("finish-migration")
    finish.add_argument("--verified-legacy-job-stopped", action="store_true")
    recovery = commands.add_parser("recover")
    recovery.add_argument("phase", choices=["record", "job"])
    recovery.add_argument("target")
    recovery.add_argument("--verified-settings-and-services", action="store_true")
    args = parser.parse_args(argv[2:])
    if args.action == "check-lease":
        system.check_lease(args.fd)
        return
    with system.locked():
        state = system.read()
        if args.action == "status":
            system.show(state)
        elif args.action == "boot":
            system.boot(state)
        elif args.action == "rollback":
            system.switch(state)
        elif args.action == "apply":
            system.switch(state, args.target)
        elif args.action == "prepare-migration":
            system.prepare_migration(state, args.target)
        elif args.action == "finish-migration":
            system.finish_migration(state, args.verified_legacy_job_stopped)
        else:
            system.recover(state, args.phase, args.target, args.verified_settings_and_services)


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (Refusal, OSError, ValueError, KeyError, TypeError, IndexError) as error:
        print(f"[fail] {error}\nInspect generation status and docs/nix-activation-recovery.md.", file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        print("[fail] activation interrupted; inspect the recorded phase before retrying", file=sys.stderr)
        sys.exit(130)
