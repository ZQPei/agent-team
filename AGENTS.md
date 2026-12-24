# Commit workflow

After completing a change in this project, run the relevant checks and tests,
then create local Git commits before handing the work back to the user.

- Review the diff and stage only changes that belong to the task. Leave
  unrelated work intact.
- Split independent changes into focused commits. Include related tests and
  documentation with each change.
- Check the staged diff for local configuration, credentials, runtime data,
  and chat history. Keep them out of version control.
- Use concise commit subjects that follow the repository's existing style.
  Omit co-author and AI attribution trailers. Verify the messages and report
  the commit IDs and any remaining changes.
- Push only when the user requests it.
