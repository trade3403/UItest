# UItest — OpenDesign Lab

Independent UI design and visual verification sandbox.

## Setup checklist

- Set this repository to Private before connecting a persistent self-hosted runner.
- Register a dedicated, isolated Linux runner for this repository (label: `ui-design`). Do not mount production repositories, credentials or Docker sockets into the design runtime unnecessarily.
- Verify Docker, available RAM/disk, and runner availability.
- Deploy OpenDesign with the [official Docker guide](https://github.com/nexu-io/open-design/blob/main/docs/deployment/docker.md), pin a reviewed version, bind the service to localhost and enable API authentication.
- Configure an authorized model provider or agent; store secrets outside Git. Do not print secrets in logs.
- Add a trusted task workflow after isolation is verified. Do not run workflows from untrusted PRs or arbitrary issue authors.

## First design task (planned)

Build a high-fidelity, interactive Chinese-language AI software development dashboard with project navigation, Git status, runner status, agent tasks, test evidence, and visual review. Use synthetic data only. Output runnable frontend source, a screenshot at 1440×900, and generation/validation logs.

## Status

Repository initialized. OpenDesign deployment, runner registration, model authorization, and generation are not verified yet.
