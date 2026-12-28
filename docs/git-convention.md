---
branch_pattern: "^[0-9]+-[a-z0-9-]+$"
ticket_prefix: ""
commit_format: "<type>(<scope>): <message>"
allowed_types:
  - feat
  - fix
  - docs
  - chore
  - refactor
  - test
---

# Git Convention

Branch naming and commit message conventions for this repository.

## Examples

### Branch names
- `001-project-todos`
- `002-mcp-server`

### Commit messages
- `feat(todos): add due dates to project todos`
- `fix(uploads): reject files without a description`
