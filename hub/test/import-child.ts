// A hub process for import.test.ts's kill test: boots on $SBOT_HOME with the fixture's fake Feishu (readers and mail)
// and the model through its own proxy, says "up" and runs until it is killed. Fictional data only.
import { boot, type Hub } from "../src/main.ts";
import { setQuiet } from "../src/log.ts";
import { proxyCall } from "../src/triage/complete.ts";
import { IMPORT_RUN } from "../src/import/quiet.ts";
import { botChats, fakeMail, fakeReader, userChats } from "./import-fixture.ts";

setQuiet(true);
process.env.SBOT_LARK_CLI = "/nonexistent/sbot-test-lark-cli";   // never the real lark-cli, whatever the machine has
let hub: Hub | undefined;
hub = await boot(undefined, {
  proxyPort: 0,
  importDeps: (pb) => async () => ({ user: fakeReader("user", userChats), bot: fakeReader("bot", botChats), mail: fakeMail(), call: proxyCall(hub!.db, pb, 60_000, IMPORT_RUN) }),
});
process.stdout.write("up\n");
