// Sends a message to the app running in the emulator, like its config page
// does, and prints the answer as JSON.
//
// Usage: node scripts/config-message.mjs <config page url> <message json>
//
// The url is the one pebble emu-app-config opens, without the query:
// http://localhost:<port>/config/<app uuid>/
const [pageUrl, message] = process.argv.slice(2);
if (!pageUrl || !message) {
  console.error("Usage: config-message.mjs <config page url> <message json>");
  process.exit(1);
}

const TIMEOUT_MS = 40_000;

function fail(reason) {
  console.error(reason);
  process.exit(1);
}

setTimeout(() => fail("The app didn't answer"), TIMEOUT_MS);

const bridge = new URL("bridge", pageUrl);
bridge.protocol = "ws:";
const socket = new WebSocket(bridge);
socket.onerror = () => fail(`Can't connect to ${bridge}`);
socket.onclose = () => fail("The emulator closed the connection");

let sent = false;
socket.onmessage = ({ data }) => {
  const event = JSON.parse(data);
  if (event.kind === "ready" && event.target === "pkjs" && !sent) {
    sent = true;
    socket.send(
      JSON.stringify({
        id: 1,
        method: "sendMessage",
        target: "pkjs",
        message: JSON.parse(message),
      }),
    );
  } else if (event.kind === "reply" && event.id === 1) {
    const reply = JSON.parse(event.json);
    if (!reply || reply.error) fail(reply?.error ?? "Empty answer");
    process.stdout.write(event.json + "\n", () => process.exit(0));
  }
};
