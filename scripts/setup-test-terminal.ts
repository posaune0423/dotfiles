import { constants } from "node:os";

const [answer, ...command] = Bun.argv.slice(2);
if (answer === undefined || !command.length) {
  console.error("Usage: setup-test-terminal.ts ANSWER COMMAND [ARG ...]");
  process.exit(1);
}

const prompt = Buffer.from("Go on? [y/N] ");
let tail = Buffer.alloc(0);
let answered = false;

// Keep stdin at EOF even though the setup command can open /dev/tty for consent.
const child = Bun.spawn(["/bin/sh", "-c", 'exec "$@" </dev/null', "setup-test-terminal", ...command], {
  terminal: {
    data(terminal, chunk) {
      const bytes = Buffer.from(chunk);
      process.stdout.write(bytes);
      if (answered) return;
      const output = Buffer.concat([tail, bytes]);
      if (output.includes(prompt)) {
        terminal.write(answer + "\n");
        answered = true;
      } else {
        tail = output.subarray(-prompt.length + 1);
      }
    },
  },
});

const code = await child.exited;
const signal = child.signalCode;
// Preserve the old wrapper's wait status when the child exits from a signal.
process.exitCode = signal === null ? code : -(typeof signal === "number" ? signal : constants.signals[signal]);
