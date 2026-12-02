# 03 — Workspace and file conventions

## Workspace structure

```text
workspace/
├── workspace.yaml
├── .storage.yaml           # Default text library configuration
├── AGENTS.md
├── .gitignore
├── content/
│   ├── Home.md
│   ├── About.md
│   └── Valuation/
│       ├── .folder.yaml
│       ├── What is valuation%3F.md
│       └── Tutorial.md
├── assets/
│   ├── images/
│   │   ├── .storage.yaml
│   │   └── logo.svg
│   ├── videos/
│   │   ├── .storage.yaml
│   │   └── demo.mp4
│   ├── audios/
│   ├── subtitles/
│   └── attachments/
├── theme/
│   ├── theme.yaml
│   ├── tokens.css
│   ├── layouts/
│   ├── templates/
│   └── collections/
├── channels/
├── agents/
└── policies/               # Protected
```

The text library excludes media payloads, nested .git directories, secrets and runtime caches. Non-secret media storage descriptors may be backed up with text configuration. Use explicit sync boundaries to avoid tracking independently synchronized objects in the root Git repository. Empty folders can contain .folder.yaml. Remote storage is private by default; public deployment is separate.

## Reversible multilingual filenames

**Confirmed:** UI titles are decoded filenames without the .md extension. Use selective reversible encoding; never replace punctuation with full-width characters or add a duplicate title field.

Proposed codec: normalize Unicode to NFC; retain ordinary Unicode, CJK, RTL and emoji. Percent-encode forbidden ASCII characters (backslash, slash, colon, asterisk, question mark, double quote, angle brackets, pipe), percent itself, ASCII controls and DEL as uppercase %HH. Encode leading dot and trailing spaces/dots. Encode the first ASCII character of reserved Windows device names (CON, PRN, AUX, NUL, COM1–9, LPT1–9 including superscript digits, with or without suffixes). Reject empty titles.

| Display title | On-disk filename |
|---|---|
| What is "AI"? | What is %22AI%22%3F.md |
| 什么是企业估值？ | 什么是企业估值？.md |
| AIとは何ですか？ | AIとは何ですか？.md |
| 기업가치 평가란? | 기업가치 평가란%3F.md |
| Évaluation d'entreprise | Évaluation d'entreprise.md |
| ما هو الذكاء الاصطناعي؟ | ما هو الذكاء الاصطناعي؟.md |
| Growth 20% | Growth 20%25.md |
| Income/market approach | Income%2Fmarket approach.md |
| literal %3F | literal %253F.md |
| CON | %43ON.md |

Decode exactly once and validate canonical form. Reversibility is relative to NFC-normalized input, not original byte sequences. External imports containing literal percent escapes must have an explicit import interpretation. Folder names use the same codec; assets encode the stem and preserve the extension. Reserved internal metadata files are exempt.

Check case-folded and normalization-equivalent collisions, file/directory collisions and platform byte/path limits. Do not truncate silently. Handle bidirectional text safely in UI. Disk filename encoding, Markdown URI encoding and website route encoding are distinct layers: never turn encoded slashes into filesystem separators. Reject traversal, symlink escape and unauthorized absolute paths.

## Version control and concurrent changes

Autosave writes local files; it is not a Git commit, push or publication. Remote failures preserve local changes. Watch external file changes; compare revisions/hashes before writing. Use temporary files and atomic replacement for single-file writes; serialize cooperating writers and validate expected revisions. Use native rename/move within the same filesystem after path and collision checks. Multi-file workflows are best-effort, with independent results rather than a general-purpose recovery journal. Authors maintain relative references. Do not expose the complete Git history to restricted agents.

```yaml
schema_version: 1
name: Demo
website:
  theme: default
channels:
  cloudflare:
    enabled: true
  wechat:
    enabled: true
```

Configuration fields are proposed, not a released schema.
