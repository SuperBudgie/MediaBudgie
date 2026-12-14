# 24 — Desktop authoring preview

![Desktop reading view with a sample workspace](desktop-preview.png)

## Run from source

Use Node 22.13 or newer and npm. From the repository root run

```sh
npm ci
npm run desktop:install
npm run desktop
```

Choose **File → Open folder** for an existing MediaBudgie workspace or **Create workspace** for an empty directory. The folder name becomes the workspace name. To launch with an existing directory, pass an absolute path.

```sh
npm run desktop -- --workspace="/absolute/path/to/Field Notes"
```

The desktop package has its own lockfile. Electron may download its platform binary on first use. The normal CLI, Core checks and MCP server do not require Electron.

## Authoring

Use the plus and folder buttons beside the workspace folder name to create private documents and folders. Search titles with Ctrl/Cmd+K. Press Escape in the search field to clear the filter. The globe and lock indicate public and private documents. Change visibility below the title and open the ellipsis menu for author and description.

Switch between Read and Edit Markdown. Open **Publish** to preview the current draft alongside the editor, choose a compatible destination, try a phone width or expand the preview. On narrow windows the panel opens over the editor. Website and WeChat previews are local only. They do not deploy content or run workspace theme code. **Theme** shows the configured theme name.

Body and property edits save locally after 500 ms of inactivity. Ctrl/Cmd+S requests an immediate save. Navigation and window close flush pending changes. The existing Core checks revisions before writing. On a conflict, compare the unsaved body with the disk version before choosing to discard changes. Copy any text you want to keep first. A failed save leaves the draft in memory. There is no crash recovery. Setting visibility to public updates frontmatter and can affect downstream workflows.

Import through Assets, then select a file to insert its relative Markdown reference. Local raster images up to 12 MB can render in previews. Network images, active HTML and embedded documents are disabled.

## Agents

The workbench starts with the current workspace catalog, which may be empty. **Settings** opens Manage agents to install the three reference packages. WeChat offers an offline article preview. S3 is a connector example whose object-key action is available through the CLI. Neither sends content to an external platform.

Select Writer or WeChat and inspect the model and instructions. Provision the selected provider's credentials in the launch environment before sending a message. For the bundled chat examples this is OPENAI_API_KEY. Never store keys in synchronized documents or manifests. A conversation starts with the first send. Only one conversation is active. Switching Agents ends the previous conversation.

Desktop chat uses empty document and creation grants. Prompts go to the reviewed model. Selecting **Include current Markdown** adds the current body to one message and asks for a complete proposed replacement. The provider can retain earlier messages within the conversation. Review both versions before applying. The workbench checks the document identity and body again. Normal revision checks also apply when saving. End chat before changing confidentiality contexts.

## Architecture and tradeoffs

This preview uses Electron to reuse the Node Core and Mastra session implementation in one application. Tauri would need a separate Node process or a port of these services. A local browser server would require managing a listener and authenticating workspace requests. Electron adds a Chromium distribution and requires updates. Reassess download size and startup on target hardware before packaging.

The host owns folder selection, file picking and one local workspace per window. The sandboxed renderer has no Node integration. A context-isolated preload forwards messages to the host, which checks the frame and dispatches a fixed set of validated operations. The renderer uses the DOM, Lucide icons, Marked and DOMPurify. Preview content cannot register handlers. No additional local HTTP service is started.

## Validation and limits

Run npm run check for the Core, CLI and typed desktop host. Run npm run desktop:test after installing desktop dependencies for an Electron smoke test with a disposable workspace. It exercises authoring without Agents, installation, previews, chat approval, multilingual filenames, conflict recovery, narrow layout and close-time saving. It does not send live model requests.

This developer preview does not implement inline rich-text editing, rename or drag-and-drop, persistent chat, custom webviews, theme builds, production connectors or signed installers. See [editor UX](05-editor-ux.md) for the broader product target.
