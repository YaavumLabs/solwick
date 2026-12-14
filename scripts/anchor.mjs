#!/usr/bin/env node
// Runs the Anchor CLI inside a pinned Docker image, so building the program needs only Docker.
// Solana's build tools do not run natively on Windows, and this keeps every machine on one toolchain.
//
//   pnpm anchor build                 anchor build
//   pnpm anchor keys list             anchor keys list
//   pnpm anchor build-and-test        anchor build, then cargo test
//   pnpm anchor exec cargo test       any other command inside the same container
//
// With Anchor installed locally you can skip this and call `anchor` directly.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IMAGE = process.env.ANCHOR_IMAGE ?? "solanafoundation/anchor:v1.0.2";
const PROGRAM = "meme_drops";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("Usage: pnpm anchor <anchor arguments>   or   pnpm anchor exec <command>");
  process.exit(2);
}
// `build-and-test` is this wrapper's own shortcut: the Rust tests load the built program, so it must exist first.
const command =
  args[0] === "build-and-test"
    ? ["bash", "-c", "anchor build && cargo test"]
    : args[0] === "exec"
      ? args.slice(1)
      : ["anchor", ...args];
if (command.length === 0) {
  console.error("Usage: pnpm anchor exec <command>");
  process.exit(2);
}

// Inside the container:
// 1. Put the program keypair where Anchor looks for it. `keys/` on the host stays the one copy that matters.
// 2. Run the command.
// 3. Copy the interface files out to `idl/`, which is committed so the website builds without Docker.
const script = `
set -e
mkdir -p target/deploy
if [ -f keys/${PROGRAM}-keypair.json ]; then cp keys/${PROGRAM}-keypair.json target/deploy/${PROGRAM}-keypair.json; fi
set +e
"$@"
status=$?
set -e
mkdir -p idl
if [ -f target/idl/${PROGRAM}.json ]; then cp target/idl/${PROGRAM}.json idl/${PROGRAM}.json; fi
if [ -f target/types/${PROGRAM}.ts ]; then cp target/types/${PROGRAM}.ts idl/${PROGRAM}.ts; fi
exit $status
`;

const result = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    // The source is shared with the host. Build output and the crate cache live in Docker volumes,
    // which are much faster than a Windows folder and survive between runs.
    "-v", `${root}:/workspace`,
    "-v", "solwick-target:/workspace/target",
    "-v", "solwick-cargo-registry:/root/.cargo/registry",
    "-v", "solwick-cargo-git:/root/.cargo/git",
    "-w", "/workspace",
    IMAGE,
    "bash", "-c", script, "anchor-wrapper", ...command,
  ],
  { stdio: "inherit" },
);

if (result.error) {
  console.error(`Could not run Docker: ${result.error.message}. Is Docker Desktop running?`);
  process.exit(1);
}
process.exit(result.status ?? 1);
