"""Compile contracts/BaoBidAuction.sol with solc 0.8.28 (py-solc-x); used by the other tools."""
import json, os
import solcx

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "contracts", "BaoBidAuction.sol")
SOLC = "0.8.28"
SETTINGS = {"optimizer": {"enabled": True, "runs": 200}, "evmVersion": "cancun"}


def build():
    solcx.install_solc(SOLC)
    std = {
        "language": "Solidity",
        "sources": {"BaoBidAuction.sol": {"content": open(SRC).read()}},
        "settings": {**SETTINGS, "outputSelection": {"*": {"*": ["abi", "evm.bytecode.object"]}}},
    }
    out = solcx.compile_standard(std, solc_version=SOLC)
    c = out["contracts"]["BaoBidAuction.sol"]["BaoBidAuction"]
    return c["abi"], "0x" + c["evm"]["bytecode"]["object"], std


if __name__ == "__main__":
    abi, code, _ = build()
    os.makedirs(os.path.join(ROOT, "contracts", "build"), exist_ok=True)
    json.dump({"abi": abi, "bytecode": code}, open(os.path.join(ROOT, "contracts", "build", "BaoBidAuction.json"), "w"), indent=1)
    print(f"built: {len(code) // 2 - 1} bytes")
