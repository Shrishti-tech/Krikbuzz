const fs = require("fs");
const path = require("path");

async function main() {
  const envPath = path.resolve(process.env.ENV_FILE || path.join(__dirname, "..", ".env"));
  let contents = "";
  try {
    contents = fs.readFileSync(envPath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  function configuredValue(key) {
    const line = contents.split(/\r?\n/).find((entry) => entry.trim().startsWith(`${key}=`));
    return line ? line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "") : "";
  }

  if (configuredValue("VAPID_PUBLIC_KEY") || configuredValue("VAPID_PRIVATE_KEY")) {
    throw new Error("VAPID settings already exist. Back up and remove both settings before generating a replacement pair.");
  }

  function setValue(input, key, value) {
    const line = `${key}=${value}`;
    const pattern = new RegExp(`^${key}=.*$`, "m");
    return pattern.test(input) ? input.replace(pattern, line) : `${input}${input && !input.endsWith("\n") ? "\n" : ""}${line}\n`;
  }

  const imported = await import("web-push");
  const webPush = imported.default || imported;
  const keys = webPush.generateVAPIDKeys();
  contents = setValue(contents, "VAPID_PUBLIC_KEY", keys.publicKey);
  contents = setValue(contents, "VAPID_PRIVATE_KEY", keys.privateKey);
  if (!configuredValue("VAPID_SUBJECT")) {
    contents = setValue(contents, "VAPID_SUBJECT", "mailto:admin@krikbuzz.example");
  }
  fs.mkdirSync(path.dirname(envPath), { recursive: true });
  fs.writeFileSync(envPath, contents, { encoding: "utf8", mode: 0o600 });
  console.log(`VAPID settings written to ${envPath}. Key values were not displayed.`);
}

main().catch((error) => {
  console.error("VAPID generation failed:", error.code || error.name || "ERROR");
  process.exitCode = 1;
});
