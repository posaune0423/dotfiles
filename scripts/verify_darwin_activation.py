"""Use the real coordinator with temporary paths and stubbed system commands."""
import importlib.util
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest

module = Path(__file__).resolve().parents[1] / "nix/modules/darwin/activation-coordinator.py"
spec = importlib.util.spec_from_file_location("coordinator", module)
coordinator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(coordinator)
System, Refusal, PLIST, LABEL = coordinator.System, coordinator.Refusal, coordinator.PLIST, coordinator.LABEL


class Fixture(System):
    def __init__(self, root):
        super().__init__(root, "fake-nix-env", "fake-nix-store")
        for parent in (self.store, self.profile.parent, self.current.parent, self.etc.parent, self.plist.parent, self.directory.parent):
            parent.mkdir(parents=True, exist_ok=True)
        self.session = "old-boot"
        self.events = []
        self.fault = ""
        self.interleave = None
        self.loaded = "absent"
        self.names = {}
        for letter in "ONM":
            name = self.store / (letter.lower() * 32 + f"-darwin-system-0.{letter}")
            (name / "etc").mkdir(parents=True)
            (name / PLIST).parent.mkdir(parents=True)
            (name / "systemConfig").write_text(str(name))
            (name / "activate").write_text("#!/bin/sh\nexit 99\n")
            command = "/var/db/dotfiles-activation/boot-controller boot"
            (name / PLIST).write_bytes(plistlib.dumps({
                "Label": LABEL, "RunAtLoad": True,
                "StandardErrorPath": "/var/db/dotfiles-activation/boot.log",
                "ProgramArguments": ["/bin/sh", "-c", "/bin/wait4path /nix/store && exec " + command],
            }))
            (name / "coordinator").touch()
            (name / "activation-coordinator").symlink_to("coordinator")
            self.names[letter] = str(name)

    def setup_current(self, letter="O", legacy=False):
        target = self.names[letter]
        self.link(self.profile.parent / "system-1-link", target)
        self.link(self.profile, "system-1-link")
        self.set_runtime(target)
        build = Path(target)
        if legacy:
            (build / "activation-coordinator").unlink()
            # The parser's pinned shape has its own fixture below.
            (build / PLIST).write_bytes(b"simulated legacy plist")
            self.plist.write_bytes((build / PLIST).read_bytes())
            self.loaded = "legacy"
        else:
            with self.locked():
                self.pin("guard", build)
                self.link(self.boot_controller, build / "activation-coordinator")
                self.plist.write_bytes((build / PLIST).read_bytes())
                self.save(
                    {"version": 1, "committed": {
                        "target": target, "profile": "system-1-link", "guard": target, "boot": self.session,
                        "generations": {"system-1-link": target}, "known": {"system-1-link": target},
                    }}, None,
                )
            self.loaded = "guarded"

    def legacy(self, build):
        assert str(build) == self.names["O"]

    def legacy_script(self, build, mode):
        self.legacy(build)
        return "#!/bin/sh\nexit 99\n"

    def link(self, path, target):
        path.unlink(missing_ok=True)
        path.symlink_to(target)

    def set_runtime(self, target):
        self.link(self.etc, Path(target) / "etc")
        self.link(self.current, target)

    def boot_id(self):
        return self.session

    def command(self, op, *args):
        with self.locked():
            state = self.read()
            return getattr(self, op)(state, *args)

    def reboot(self, retain_current):
        self.session += "-next"
        if not retain_current:
            self.current.unlink(missing_ok=True)
        if self.plist.exists():
            self.loaded = "guarded" if b"boot-controller" in self.plist.read_bytes() else "legacy"

    def run(self, *command, capture=False, inherit=False):
        self.events.append(command)
        if command[0] == self.nix_store:
            self.assert_lease()
            self.link(Path(command[2]), command[4])
        elif command[0] == self.nix_env:
            self.assert_lease()
            mode = command[3]
            assert mode in ("--set", "--switch-generation")
            if self.fault == "record-before-link":
                return subprocess.CompletedProcess(command, 10)
            if mode == "--switch-generation":
                name = f"system-{command[4]}-link"
            else:
                links = self.generations()[1]
                name = f"system-{len(links)+1}-link"
                self.link(self.profile.parent / name, command[4])
            if self.fault == "record-after-link":
                return subprocess.CompletedProcess(command, 10)
            self.link(self.profile, name)
            if self.fault == "record-after-switch":
                return subprocess.CompletedProcess(command, 10)
        elif command[:3] == ("/bin/launchctl", "print", f"system/{LABEL}"):
            if self.loaded == "absent":
                return subprocess.CompletedProcess(command, 1, "", "Could not find service")
            argument = coordinator.BOOT_ARGUMENT if self.loaded == "guarded" else "legacy-in-store"
            listing = f"path = /{PLIST}\narguments = {{\n /bin/sh\n -c\n {argument}\n}}\n"
            return subprocess.CompletedProcess(command, 0, listing, "")
        elif command[:3] == ("/bin/launchctl", "print", "system"):
            listing = LABEL if self.loaded != "absent" else ""
            return subprocess.CompletedProcess(command, 0, f"services = {{\n  {listing}\n}}\n", "")
        elif command[:3] == ("/bin/launchctl", "bootstrap", "system"):
            self.assert_lease()
            if self.fault == "job-load":
                return subprocess.CompletedProcess(command, 20)
            self.loaded = "guarded"
        else:
            raise AssertionError(f"unexpected system command: {command!r}")
        return subprocess.CompletedProcess(command, 0)

    def activate(self, build, mode):
        self.assert_lease()
        target = str(build)
        self.events.append((mode, target))
        if mode == "check":
            return 1 if self.fault == "denied" else 0
        if self.interleave:
            self.interleave()
        if self.fault == "before-write":
            return 1
        self.link(self.etc, build / "etc")
        if self.fault == "interrupted":
            raise KeyboardInterrupt
        if self.fault == "after-etc":
            return 7
        self.link(self.current, target)
        return 8 if self.fault == "after-current" else 0

    def assert_lease(self):
        # A separate open description must be blocked while the coordinator is in a child.
        try:
            with System(self.root, self.nix_env, self.nix_store).locked():
                raise AssertionError("write occurred without exclusive ownership")
        except Refusal as error:
            assert "holds the activation lock" in str(error)


class TestActivation(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory(prefix="dotfiles-generation-test-"))
        self.system = Fixture(Path(directory).resolve())
        self.target = self.system.names["N"]

    def verify(self, expected, pending=None, loaded="guarded"):
        observed = self.system.observe()
        records = {name: key for key, name in self.system.names.items()}
        etc = str(Path(observed["etc"]).parent) if observed["etc"] is not None else None
        actual = tuple(records.get(key, "-") for key in (self.system.selected(observed), observed["current"], etc))
        self.assertEqual("".join(actual), expected)
        state = self.system.read()
        self.assertEqual(state and state["pending"] and state["pending"]["phase"], pending)
        self.assertEqual(self.system.loaded, loaded)
        print(f"{self._testMethodName}\t{'/'.join(actual)}\t{pending or '-'}\t{loaded}")

    def refused(self, pattern, op, *args):
        with self.assertRaisesRegex(Refusal, pattern):
            self.system.command(op, *args)

    def test_apply(self):
        self.system.setup_current()
        self.system.command("switch", self.target)
        self.verify("NNN")

    def test_replaced_registration_blocks_before_write(self):
        self.system.setup_current()
        self.system.loaded = "legacy"
        self.refused("not confirmed as the registered guarded job", "switch", self.target)
        self.verify("OOO", loaded="legacy")

    def test_lease_survives_launcher_scope(self):
        child_code = "import os, sys; os.fstat(int(sys.argv[1])); sys.stdin.read()"
        with self.system.locked():
            child = subprocess.Popen(
                [sys.executable, "-c", child_code, str(self.system.lease)],
                stdin=subprocess.PIPE, pass_fds=(self.system.lease,),
            )
        try:
            with self.assertRaisesRegex(Refusal, "holds the activation lock"):
                with self.system.locked():
                    self.fail("writer entered while the child still held the activation lock")
        finally:
            child.communicate(timeout=5)
        self.assertEqual(child.returncode, 0)
        with self.system.locked():
            self.system.check_lease(self.system.lease)
        with (self.system.directory / "lock").open() as unheld:
            with self.assertRaisesRegex(Refusal, "was not held"):
                self.system.check_lease(unheld.fileno())

    def test_denied(self):
        self.system.setup_current()
        self.system.fault = "denied"
        self.refused("preflight checks exited", "switch", self.target)
        self.verify("OOO")
        self.assertFalse(any(event[0] in ("apply", self.system.nix_env) for event in self.system.events))

    def test_inline_denial_after_preflight(self):
        self.system.setup_current()
        self.system.fault = "before-write"
        self.refused("activate exited 1", "switch", self.target)
        self.verify("OOO", "ACTIVATING")

    def test_partial_after_etc(self):
        self.system.setup_current()
        self.system.fault = "after-etc"
        self.refused("activate exited 7", "switch", self.target)
        self.verify("OON", "ACTIVATING")

    def test_interrupted_and_followup(self):
        self.system.setup_current()
        self.system.fault = "interrupted"
        with self.assertRaises(KeyboardInterrupt):
            self.system.command("switch", self.target)
        self.refused("ACTIVATING", "switch", self.system.names["M"])
        self.refused("ACTIVATING", "boot")
        self.refused("does not permit", "recover", "record", self.target, True)
        self.verify("OON", "ACTIVATING")

    def test_nonzero_with_both_runtime_links(self):
        self.system.setup_current()
        self.system.fault = "after-current"
        self.refused("activate exited 8", "switch", self.target)
        self.refused("does not permit", "recover", "record", self.target, True)
        self.verify("ONN", "ACTIVATING")

    def test_record_failure_and_retry(self):
        self.system.setup_current()
        self.system.fault = "record-before-link"
        with self.assertRaises(Refusal) as failure:
            self.system.command("switch", self.target)
        for detail in (
            "only recording the system profile failed", self.target, "/run/current-system", "/etc/static",
            "/nix/var/nix/profiles/system-*-link", "--list-generations", "settings and services",
            "concurrent apply, rollback, or newer generation", "may repeat their effects",
        ):
            self.assertIn(detail, str(failure.exception))
        self.verify("ONN", "RECORD_FAILED")
        self.refused("confirm the settings", "recover", "record", self.target, False)
        self.system.fault = ""
        self.system.command("recover", "record", self.target, True)
        self.assertEqual([op for op, *_ in self.system.events].count("apply"), 1)
        self.verify("NNN")

    def test_record_failure_after_link_reuses_exact_link(self):
        self.system.setup_current()
        self.system.fault = "record-after-link"
        self.refused("recording", "switch", self.target)
        self.verify("ONN", "RECORD_FAILED")
        self.system.fault = ""
        self.system.command("recover", "record", self.target, True)
        self.assertEqual(len(self.system.generations()[1]), 2)
        self.verify("NNN")

    def test_conflicting_link_blocks_recovery(self):
        self.system.setup_current()
        self.system.fault = "record-after-link"
        self.refused("recording", "switch", self.target)
        self.system.link(self.system.profile.parent / "system-3-link", self.system.names["M"])
        self.refused("generation history changed", "recover", "record", self.target, True)
        self.verify("ONN", "RECORD_FAILED")

    def test_record_error_after_switch_and_job_only(self):
        self.system.setup_current()
        self.system.fault = "record-after-switch"
        self.refused("recording", "switch", self.target)
        self.verify("NNN", "DAEMON_PENDING")
        self.refused("does not permit", "recover", "record", self.target, True)
        self.system.command("recover", "job", self.target, True)
        self.assertEqual([op for op, *_ in self.system.events].count(self.system.nix_env), 1)
        self.verify("NNN")

    def test_competing_apply_rollback_and_daemon(self):
        self.system.setup_current()
        def contend():
            for op, args in (("switch", (self.system.names["M"],)), ("switch", ()), ("boot", ())):
                with self.assertRaisesRegex(Refusal, "holds the activation lock"):
                    with System(self.system.root, self.system.nix_env, self.system.nix_store).locked():
                        getattr(self.system, op)(self.system.read(), *args)
        self.system.interleave = contend
        self.system.command("switch", self.target)
        self.verify("NNN")

    def reboot_unrecorded(self, retains_link):
        self.system.setup_current()
        self.system.fault = "record-before-link"
        self.refused("recording", "switch", self.target)
        self.system.reboot(retains_link)
        self.refused("RECORD_FAILED", "boot")
        self.refused("same boot|this boot", "recover", "record", self.target, True)
        self.verify("ONN" if retains_link else "O-N", "RECORD_FAILED")

    def test_reboot_pending_preserved_current(self):
        self.reboot_unrecorded(True)

    def test_reboot_pending_lost_current(self):
        self.reboot_unrecorded(False)

    def test_reboot_normal(self):
        self.system.setup_current()
        self.system.command("switch", self.target)
        self.system.reboot(False)
        self.refused("boot job has not completed", "switch", self.system.names["M"])
        self.system.command("boot")
        self.verify("NNN")

    def test_reboot_preflight_denial(self):
        self.system.setup_current()
        self.system.reboot(False)
        self.system.fault = "denied"
        self.refused("boot checks exited", "boot")
        self.verify("O-O")
        self.assertNotIn("boot", [op for op, *_ in self.system.events])

    def test_reboot_does_not_finalize_pending_job(self):
        self.system.setup_current()
        self.system.fault = "record-after-switch"
        self.refused("recording", "switch", self.target)
        self.system.reboot(True)
        self.refused("DAEMON_PENDING", "boot")
        self.refused("this boot", "recover", "job", self.target, True)
        self.verify("NNN", "DAEMON_PENDING")

    def test_reboot_mismatch(self):
        self.system.setup_current()
        self.system.reboot(True)
        self.system.link(self.system.current, self.target)
        self.refused("differs from committed boot target", "boot")
        self.verify("ONO")

    def test_rollback_success(self):
        self.system.setup_current()
        self.system.command("switch", self.target)
        self.system.command("switch")
        self.verify("OOO")

    def test_rollback_ignores_unconfirmed_generation(self):
        self.system.setup_current()
        unconfirmed = self.system.names["M"]
        self.system.link(self.system.profile.parent / "system-2-link", unconfirmed)
        with self.system.locked():
            state = self.system.read()
            state["committed"]["generations"]["system-2-link"] = unconfirmed
            self.system.save(state, None)
        self.system.command("switch", self.target)
        self.system.command("switch")
        self.assertEqual(self.system.generations()[0], "system-1-link")
        self.verify("OOO")

    def test_rollback_deny(self):
        self.system.setup_current()
        self.system.command("switch", self.target)
        self.system.fault = "denied"
        self.refused("preflight checks exited", "switch")
        self.verify("NNN")

    def test_rollback_interrupt(self):
        self.system.setup_current()
        self.system.command("switch", self.target)
        self.system.fault = "interrupted"
        with self.assertRaises(KeyboardInterrupt):
            self.system.command("switch")
        self.verify("NNO", "ACTIVATING")

    def test_unmigrated(self):
        self.system.setup_current(legacy=True)
        self.refused("legacy activate-system may still write", "switch", self.target)
        self.verify("OOO", loaded="legacy")

    def test_migration_and_exact_legacy_rollback(self):
        self.system.setup_current(legacy=True)
        self.system.command("prepare_migration", self.target)
        self.refused("a new boot is required", "finish_migration", True)
        self.verify("OOO", "MIGRATING", "legacy")
        self.system.reboot(False)
        self.refused("MIGRATING", "boot")
        self.verify("O-O", "MIGRATING")
        self.system.command("finish_migration", True)
        self.verify("OOO")
        self.system.command("switch", self.target)
        self.system.command("switch")
        self.verify("OOO")
        self.system.reboot(False)
        self.system.command("boot")
        self.verify("OOO")

    def test_migration_refuses_unknown_registration(self):
        self.system.setup_current(legacy=True)
        self.system.command("prepare_migration", self.target)
        self.system.reboot(False)
        self.system.loaded = "legacy"
        self.refused("could not confirm the guarded job", "finish_migration", True)
        self.verify("O-O", "MIGRATING", "legacy")

    def test_fresh_denial(self):
        self.system.fault = "denied"
        self.refused("preflight checks exited", "switch", self.target)
        self.verify("---", loaded="absent")

    def test_fresh_failed_job_registration(self):
        self.system.fault = "job-load"
        self.refused("registration exited 20", "switch", self.target)
        self.verify("NNN", "DAEMON_PENDING", "absent")
        self.system.fault = ""
        self.system.command("recover", "job", self.target, True)
        self.verify("NNN")

    def test_unreadable_state(self):
        self.system.setup_current()
        self.system.journal.write_text("{")
        with self.assertRaises(json.JSONDecodeError):
            self.system.command("switch", self.target)
        self.assertEqual(self.system.observe()["current"], self.system.names["O"])


if __name__ == "__main__":
    print("case\tprofile/current/etc\tpending\tloaded job")
    unittest.main(argv=[sys.argv[0]], verbosity=2)
