#!/usr/bin/env bash
# Sends the final deploy for the built program on devnet.
#
#   pnpm program:build
#   pnpm program:upload     # fills the deploy buffer at a pace the public RPC accepts
#   pnpm program:deploy     # this script
#
# The upload lives in a buffer account with a fixed local key (keys/deploy-buffer.json), so this
# command finds it complete and only has the last transaction to send. Without the upload step it
# still works, slowly: each attempt writes the chunks that are missing, and progress adds up.
# Run from the repository root, inside the build image.
set -u

URL="${SOLANA_RPC_URL:-https://api.devnet.solana.com}"
PROGRAM=meme_drops
WALLET=keys/deployer.json
BUFFER=keys/deploy-buffer.json
ATTEMPTS="${DEPLOY_ATTEMPTS:-12}"
ATTEMPT_SECONDS="${DEPLOY_ATTEMPT_SECONDS:-180}"

if [ ! -f "target/deploy/$PROGRAM.so" ]; then
  echo "target/deploy/$PROGRAM.so is missing. Build first: pnpm program:build"
  exit 1
fi
if [ ! -f "$BUFFER" ]; then
  solana-keygen new --no-bip39-passphrase --silent --outfile "$BUFFER" >/dev/null
fi

PROGRAM_ID=$(solana-keygen pubkey "target/deploy/$PROGRAM-keypair.json")
echo "Program  $PROGRAM_ID"
echo "Buffer   $(solana-keygen pubkey "$BUFFER")"
echo "Balance  $(solana balance --url "$URL" --keypair "$WALLET" 2>&1 | tail -1)"

for attempt in $(seq 1 "$ATTEMPTS"); do
  started=$(date +%s)
  # Seed phrases are never printed: the buffer key is already a file.
  output=$(timeout "$ATTEMPT_SECONDS" solana program deploy "target/deploy/$PROGRAM.so" \
    --program-id "target/deploy/$PROGRAM-keypair.json" \
    --buffer "$BUFFER" \
    --url "$URL" \
    --keypair "$WALLET" \
    --use-rpc \
    --max-sign-attempts 20 2>&1)
  status=$?
  echo "Attempt $attempt: exit $status after $(( $(date +%s) - started ))s"
  if [ "$status" -eq 0 ]; then
    echo "$output" | grep -E "Program Id|Signature" | tail -2
    echo "Deployed. Balance $(solana balance --url "$URL" --keypair "$WALLET" 2>&1 | tail -1)"
    rm -f "$BUFFER"
    exit 0
  fi
  echo "$output" | grep -E "^Error" | tail -1
done

echo "Not deployed after $ATTEMPTS attempts. Run it again to continue from the same buffer."
exit 1
