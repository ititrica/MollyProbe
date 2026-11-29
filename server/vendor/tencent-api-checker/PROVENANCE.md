# MollyProbe integration / changes

Source: Tencent/AI-Infra-Guard, commit cae129bc7ad58423f555b4bb66a113a405a190f0,
services/api_checker. License: Apache-2.0 (root LICENSE retained verbatim).

Original files listed in provenance.json are byte-identical copies of that commit.
The repository root license is LICENSE; the original third-party notice's
License.txt link is historical. The original PAMELA README contains older hashes;
provenance.json records the actual pinned file digest used here.

audit-data.json was generated from literal Python AST assignments in relay_audit.py:
FAMILY_ALIASES, _IDENTITY_PROMPTS, _REAL_PIP_COMMANDS, GLITCH_TOKENS,
GLITCH_FAMILY_SIGNATURES. No question or signature constants were invented.

MollyProbe TypeScript adaptations live in server/aig/ and server/engine-plan.ts.
They preserve probe prompts, PAMELA normalization/reference filtering/JSD, and
native signature structure checks, while adapting transport to Workers and the
existing cancellable queue. Duplicate random-number sampling is replaced by the
existing lm-detector array layer without cross-applying calibration. QTest is
not included because no independent trusted reference endpoint is configured.
GSM8K is a separately licensed, user-approved math benchmark, not Tencent data.
See docs/BENCHMARKS.md for budgets, scoring, missing evidence and adaptations.

PAMELA data attribution: Tomáš Bruckner, "Single-token output distributions as
behavioral fingerprints of large language models", DOI 10.5281/zenodo.21278557,
https://zenodo.org/records/21278557. License CC BY 4.0, verified in the record's
metadata on 2026-11-29. License text retained in PAMELA-CC-BY-4.0.txt.
The bundled reference file is unchanged; runtime uses Study A cells with
n_valid >= 10. Neither the author nor Tencent endorses MollyProbe's reports.
