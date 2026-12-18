# Security Policy

Ignite is an early-development project. Security fixes are welcome, but a release or a passing test suite is not a claim that the application is suitable for every event or environment.

## Reporting a vulnerability

Do not post exploit details, credentials, camera recordings, or personal data in a public issue.

After the GitHub repository is created, the maintainer should enable GitHub Private Vulnerability Reporting. When that feature is enabled, use the repository's **Security → Report a vulnerability** form. GitHub documents repository setup here: <https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository>.

If private reporting is not enabled, contact the maintainer through the GitHub profile for `ddtamn` and request a private reporting channel. Send only the information needed to reproduce the issue. Do not attach camera footage or raw hand landmarks.

## Scope

Report vulnerabilities in the Ignite source, local asset preparation, event import/export, camera lifecycle, runtime ownership, command protocol, and build workflow. Include the affected version or commit, browser and OS, impact, and concise reproduction steps when safe.

The application processes camera input locally and has no backend service. Report any behavior that sends camera frames, landmarks, or private diagnostics outside the local browser as a security issue.
