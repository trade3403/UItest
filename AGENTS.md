# GlobalChat UI redesign engineering policy

For every design batch, start by reading the applicable OpenDesign Skill. Follow [the GlobalChat design workflow](design-v3/DESIGN-WORKFLOW.md), including its owner approval gates.

Use the unchanged original app and its 73 documented UI states as the baseline before redesigning. Record routes, entry points, and business bindings. Distinguish demo states from real services. Keep baseline source in `original/` and implement experimental designs in `design-v3/` using synthetic data and compatible uni-app components.

Present one proposal following the approved direction. Obtain explicit owner approval before compiling the design batch and again before committing or pushing it. Obtain explicit owner approval of the complete visual baseline before integrating it into production.

Do not modify WeChat, deploy live services, or publish secrets or real account data. Only report checks supported by actual build and test evidence.
