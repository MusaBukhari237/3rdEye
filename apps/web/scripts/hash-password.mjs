// Makes APP_PASSWORD_HASH:  node scripts/hash-password.mjs
// The password is typed here (hidden) or piped in, so it stays out of shell history.
import bcrypt from "bcryptjs";

function readHidden(prompt) {
  return new Promise((resolve) => {
    const { stdin, stderr } = process;
    stderr.write(prompt);
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === "\u0003") process.exit(1); // Ctrl+C
        if (char === "\r" || char === "\n" || char === "\u0004") {
          stdin.off("data", onData);
          stdin.setRawMode(false);
          stdin.pause();
          stderr.write("\n");
          return resolve(value);
        }
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else value += char;
      }
    };
    stdin.on("data", onData);
    stdin.resume();
  });
}

async function readPiped() {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text.replace(/\r?\n$/, "");
}

let password;
if (process.stdin.isTTY) {
  password = await readHidden("New password: ");
  if ((await readHidden("Repeat it:    ")) !== password) {
    console.error("The two passwords differ.");
    process.exit(1);
  }
} else {
  password = await readPiped();
}

if (password.length < 8) {
  console.error("Use at least 8 characters.");
  process.exit(1);
}
if (bcrypt.truncates(password)) {
  console.error("Too long: bcrypt only reads the first 72 bytes.");
  process.exit(1);
}

const hash = await bcrypt.hash(password, 12);
console.log(`\nFor Vercel (paste the value as it is):\n${hash}`);
console.log(`\nFor a .env file ($ must be escaped):\nAPP_PASSWORD_HASH=${hash.replaceAll("$", "\\$")}`);
