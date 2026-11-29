# Scheduled QA candidate pull

The fixed request workflow accepts an optional scheduled input path. Existing owner requests and verify runs keep their original entry points. The pull uses the existing source read connection and QA deployment connection.

Before enabling the QA schedule, merge both the reviewed fixed request workflow and the source baseline receipt reader. Create the `qa-release` environment with a single required reviewer, the repository owner. Restrict its deployment policy to the `main` branch, disable administrator bypass, and allow the sole owner to review runs initiated by their own scheduled actor. The workflow independently verifies the required reviewer and main branch policy, then checks the GitHub approval record before exposing deploy credentials to the release step.

Set the repository variable `QA_RECEIPT_URL` to the exact existing public QA build receipt URL in the release policy. The workflow checks it against a pinned digest. Set `QA_HANDOFF_NAMESPACE` to the prefix of the existing source handoff artifact, before `-qa-release-request-`. Set `QA_AUTO_PULL` to `true` after checking the owner of the scheduled actor. Set it to `false` to stop new scheduled pulls. Manual owner requests remain available.

The owner reviews the exact SHA in the environment job and the baseline and source run in the run summary. Successful runs archive only the public publication receipt. If publication started but did not produce a successful receipt, compare the live receipt and Worker version before recovery. A new scheduled run requires fresh owner approval.
