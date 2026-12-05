# Contributing to Feedback Duck Worker

We welcome bug reports, documentation fixes, and pull requests.

## Before you open a large PR

1. Open an issue first to describe the change and your reason.
2. Wait for alignment on scope before you write large changes.
3. Keep the v1 request and response contract unchanged.

## Checks

Run the verification script before you push:

```bash
./scripts/verify.sh
```

The script runs typecheck, Biome checks, Vitest tests, and a Wrangler dry run.
Add unit tests for every new behavior or bug fix.

## License

This project uses the MIT License in [LICENSE](LICENSE).
Your contributions are licensed under the same MIT License.
You do not need to sign a CLA.
