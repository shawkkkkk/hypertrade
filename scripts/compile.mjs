import fs from "node:fs";
import path from "node:path";
import solc from "solc";
export function compile(extra = {}) {
  const inputs = { ...extra };
  for (const file of ["Hypertrade.sol", "Testnet.sol", "RehearsalHouse.sol"])
    inputs[file] = { content: fs.readFileSync("contracts/" + file, "utf8") };
  const settings = {
    optimizer: { enabled: true, runs: 200 },
    viaIR: true,
    evmVersion: "paris",
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
  };
  const result = JSON.parse(
    solc.compile(
      JSON.stringify({ language: "Solidity", sources: inputs, settings }),
      {
        import(key) {
          if (!key.startsWith("@openzeppelin/contracts/"))
            return { error: "Unexpected import" };
          return {
            contents: fs.readFileSync(path.join("node_modules", key), "utf8"),
          };
        },
      },
    ),
  );
  const failures = (result.errors ?? []).filter((x) => x.severity === "error");
  if (failures.length)
    throw Error(failures.map((x) => x.formattedMessage).join("\n"));
  return result.contracts;
}
