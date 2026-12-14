#!/usr/bin/env node
// Runs the Anchor CLI inside a pinned Docker image, so building the program needs only Docker.
// Solana's build tools do not run natively on Windows, and this keeps every machine on one toolchain.
//
//   pnpm anchor build                 anchor build, for the program format devnet accepts
//   pnpm anchor keys list             anchor keys list
//   pnpm anchor build-and-test        anchor build, then cargo test
//   pnpm anchor exec cargo test       any other command inside the same container
//
// With the Solana 4.x tools and Anchor installed locally you can skip this:
//   cargo build-sbf --arch v3 && anchor idl build -o idl/meme_drops.json -t idl/meme_drops.ts

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Built from docker/Dockerfile: the Anchor image plus Solana build tools that can produce SBPF v3.
const IMAGE = process.env.ANCHOR_IMAGE ?? "solwick-anchor:agave-v4.4.2";
const PROGRAM = "meme_drops";
// The SBPF version the program is compiled for. SIMD-0500 makes v3 the minimum for new
// deployments. Devnet (cluster 4.5.0, December 2026) enforces it and refuses anything older with
// "sbpf_version ... not enabled". https://solana.com/upgrades/sbpfv3-programs
const SBPF_ARCH = process.env.SBPF_ARCH ?? "v3";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Build the image on first use. An image named through ANCHOR_IMAGE is the caller's to provide.
if (!process.env.ANCHOR_IMAGE && spawnSync("docker", ["image", "inspect", IMAGE], { stdio: "ignore" }).status !== 0) {
  console.error(`Building the ${IMAGE} image. This happens once and takes a few minutes.`);
  const built = spawnSync("docker", ["build", "-t", IMAGE, "-f", path.join(root, "docker", "Dockerfile"), path.join(root, "docker")], { stdio: "inherit" });
  if (built.status !== 0) {
    console.error("Could not build the image. Is Docker Desktop running?");
    process.exit(1);
  }
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("Usage: pnpm anchor <anchor arguments>   or   pnpm anchor exec <command>");
  process.exit(2);
}

// The build runs in two steps. The program is compiled by the Solana build tool directly, because
// the Anchor CLI in the image asks for older platform tools that cannot produce SBPF v3. The
// Anchor CLI then only generates the interface files.
// The interface build compiles the test dependencies too, so it must use the image's default
// Rust toolchain. Left alone, the Anchor CLI picks the toolchain named "stable", which is older.
const BUILD = [
  `cargo build-sbf --arch ${SBPF_ARCH}`,
  "mkdir -p target/idl target/types",
  `RUSTUP_TOOLCHAIN=$(rustup default | cut -d" " -f1) anchor idl build -o target/idl/${PROGRAM}.json -t target/types/${PROGRAM}.ts`,
].join(" && ");

// `build` with no further arguments and `build-and-test` are this wrapper's own shortcuts.
// The Rust tests load the built program, so it must exist first.
let command;
if (args[0] === "build-and-test") {
  command = ["bash", "-c", `${BUILD} && cargo test`];
} else if (args[0] === "build" && args.length === 1) {
  command = ["bash", "-c", BUILD];
} else if (args[0] === "exec") {
  command = args.slice(1);
} else {
  command = ["anchor", ...args];
}
if (command.length === 0) {
  console.error("Usage: pnpm anchor exec <command>");
  process.exit(2);
}

// Inside the container:
// 1. Put the program keypair where Anchor looks for it. `keys/` on the host stays the one copy that matters.
// 2. Run the command.
// 3. Copy the interface files out to `idl/`, which is committed so the website builds without Docker,
//    and the program binary to `.artifacts/`, which is not committed.
const script = `
set -e
mkdir -p target/deploy
if [ -f keys/${PROGRAM}-keypair.json ]; then cp keys/${PROGRAM}-keypair.json target/deploy/${PROGRAM}-keypair.json; fi
set +e
"$@"
status=$?
set -e
mkdir -p idl .artifacts
if [ -f target/idl/${PROGRAM}.json ]; then cp target/idl/${PROGRAM}.json idl/${PROGRAM}.json; fi
if [ -f target/types/${PROGRAM}.ts ]; then cp target/types/${PROGRAM}.ts idl/${PROGRAM}.ts; fi
if [ -f target/deploy/${PROGRAM}.so ]; then cp target/deploy/${PROGRAM}.so .artifacts/${PROGRAM}.so; fi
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
