import { recoverMessageAddress, type Hex } from "viem";
import { config } from "./config";

/*
 * The auctioneer's laptop (tools/auctioneer.py with --site) signs in with the
 * contract operator's key, the one it already uses on Sepolia:
 * "Authorization: BaoBid <unix seconds>.<signature>" over the message
 * "BaoBid relay <unix seconds>", accepted for two minutes. So no secret has
 * to be stored on this server. `next dev` also accepts "Bearer dev".
 */
export async function isOperator(req: Request): Promise<boolean> {
  const auth = req.headers.get("authorization") ?? "";
  if (process.env.NODE_ENV === "development" && auth === "Bearer dev") return true;
  const m = /^BaoBid (\d{9,11})\.(0x[0-9a-fA-F]{130})$/.exec(auth);
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 120) return false;
  try {
    const who = await recoverMessageAddress({ message: `BaoBid relay ${m[1]}`, signature: m[2] as Hex });
    return who.toLowerCase() === config.operator.toLowerCase();
  } catch {
    return false;
  }
}
