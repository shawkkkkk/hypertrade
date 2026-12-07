import { build } from "vite";
import { compile } from "./compile.mjs";
import fs from "node:fs";
const contracts = compile();
fs.mkdirSync("artifacts", { recursive: true });
for (const [source, name] of [
  ["Hypertrade.sol", "Hypertrade"],
  ["RehearsalHouse.sol", "RehearsalHouse"],
  ...["TestUSDC", "ReceiverFeed", "TestHouse", "StakingTestHouse"].map(
    (name) => ["Testnet.sol", name],
  ),
]) {
  fs.writeFileSync(
    "artifacts/" + name + ".json",
    JSON.stringify(contracts[source][name]),
  );
}
fs.writeFileSync(
  "src/generated-house.json",
  JSON.stringify({
    abi: contracts["Testnet.sol"].StakingTestHouse.abi,
    bytecode:
      "0x" + contracts["Testnet.sol"].StakingTestHouse.evm.bytecode.object,
  }),
);
await build();
await import("./package-worker.mjs");
