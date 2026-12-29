"""Give the setup test a terminal while leaving its stdin closed."""

import errno
import os
import pty
import sys


answer, *command = sys.argv[1:]
prompt = b"Go on? [y/N] "
pid, terminal = pty.fork()
if pid == 0:
    with open(os.devnull, "rb") as empty:
        os.dup2(empty.fileno(), 0)
    os.execvp(command[0], command)

tail = b""
answered = False
try:
    while True:
        try:
            chunk = os.read(terminal, 4096)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            break
        if not chunk:
            break
        sys.stdout.buffer.write(chunk)
        sys.stdout.buffer.flush()
        if not answered and prompt in tail + chunk:
            os.write(terminal, (answer + "\n").encode())
            answered = True
        tail = (tail + chunk)[-len(prompt) :]
finally:
    os.close(terminal)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
