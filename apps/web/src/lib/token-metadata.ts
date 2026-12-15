/**
 * Gives the devnet test USDC mint a name, symbol and logo that wallets show (Metaplex
 * token metadata). Runs once at boot: if the metadata account is missing it is created,
 * signed by the price signer, which is the mint authority. Idempotent.
 */
import { PublicKey, SYSVAR_RENT_PUBKEY, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { DEVNET } from "@tokay/options/devnet";
import { connection, priceSigner } from "./options-server";

const METADATA_PROGRAM = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
export const TOKEN_META = { name: "Tokay Test USDC", symbol: "tUSDC", uri: "https://tokay-terminal.onrender.com/token/tusdc.json" };

const str = (s: string) => { const b = Buffer.from(s, "utf8"); const l = Buffer.alloc(4); l.writeUInt32LE(b.length); return Buffer.concat([l, b]); };

/** CreateMetadataAccountV3 (instruction 33): DataV2 with no creators, collection or uses; mutable. */
function createIx(mint: PublicKey, authority: PublicKey, metadata: PublicKey) {
  const data = Buffer.concat([
    Buffer.from([33]), str(TOKEN_META.name), str(TOKEN_META.symbol), str(TOKEN_META.uri),
    Buffer.from([0, 0]), // seller fee basis points (u16)
    Buffer.from([0, 0, 0]), // creators, collection, uses: None
    Buffer.from([1]), // is mutable
    Buffer.from([0]), // collection details: None
  ]);
  return new TransactionInstruction({
    programId: METADATA_PROGRAM,
    keys: [
      { pubkey: metadata, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: authority, isSigner: true, isWritable: true },
      { pubkey: authority, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data,
  });
}

export async function ensureTokenMetadata() {
  const signer = priceSigner();
  if (!signer) return;
  const mint = new PublicKey(DEVNET.testUsdcMint);
  const [metadata] = PublicKey.findProgramAddressSync([Buffer.from("metadata"), METADATA_PROGRAM.toBuffer(), mint.toBuffer()], METADATA_PROGRAM);
  const c = connection();
  if (await c.getAccountInfo(metadata)) return;
  const sig = await sendAndConfirmTransaction(c, new Transaction().add(createIx(mint, signer.publicKey, metadata)), [signer], { commitment: "confirmed" });
  console.log(`[token] test USDC metadata created: ${sig}`);
}
