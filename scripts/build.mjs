import { build } from "vite";
import { compile } from "./compile.mjs";
import fs from "node:fs";
const contracts = compile();
fs.mkdirSync("artifacts", { recursive: true });
for (const name of ["Hypertrade", "TestUSDC", "ReceiverFeed", "TestHouse"]) {
  const source = name === "Hypertrade" ? "Hypertrade.sol" : "Testnet.sol";
  fs.writeFileSync(
    "artifacts/" + name + ".json",
    JSON.stringify(contracts[source][name]),
  );
}
fs.writeFileSync(
  "src/generated-house.json",
  JSON.stringify({
    abi: contracts["Testnet.sol"].TestHouse.abi,
    bytecode: "0x" + contracts["Testnet.sol"].TestHouse.evm.bytecode.object,
  }),
);
await build();
await import("./package-worker.mjs");
