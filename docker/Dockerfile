# The build environment for the Solana program: the Anchor image, with newer Solana build tools.
#
# The stock Anchor image ships build tools that can only produce SBPF v0 to v2 programs. Since
# SIMD-0500, clusters accept only SBPF v3 for new deployments, and devnet already enforces it.
# The Agave 4.x tools build v3 by default.
#
# scripts/anchor.mjs builds this image the first time it is needed.
FROM solanafoundation/anchor:v1.0.2

ARG AGAVE_VERSION=v4.4.2
RUN sh -c "$(curl -sSfL https://release.anza.xyz/${AGAVE_VERSION}/install)" \
    && solana --version \
    && cargo-build-sbf --version

# The Rust tests run the program inside LiteSVM, whose current release needs Rust 1.97.1 or later.
# The program itself is compiled by the platform tools' own compiler, not this one.
ARG RUST_VERSION=1.97.1
RUN rustup toolchain install ${RUST_VERSION} --profile minimal \
    && rustup default ${RUST_VERSION} \
    && rustc --version

# Fetch the SBPF platform tools now, so the first real build does not have to.
RUN cargo new --lib /tmp/warmup \
    && cd /tmp/warmup \
    && cargo build-sbf \
    && rm -rf /tmp/warmup \
    && ls /root/.cache/solana
