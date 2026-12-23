# AI SDK issues

Small reproductions of behaviour in the [AI SDK](https://github.com/vercel/ai). Each folder is a separate project with its own dependencies and README, and runs without an API key.

| Folder | What it shows |
| --- | --- |
| [compaction-persistence](./compaction-persistence) | A summary made in `prepareStep` is not in the stored UI messages, so the next turn starts from the full history again. |
