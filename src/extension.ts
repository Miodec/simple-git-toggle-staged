// extension.ts
import * as vscode from "vscode";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

export function activate(context: vscode.ExtensionContext) {
  let disposable = vscode.commands.registerCommand(
    "gitAddCommand.toggleFiles",
    async () => {
      exec(
        "git status --porcelain",
        { cwd: vscode.workspace.rootPath },
        async (err, stdout) => {
          if (err) {
            vscode.window.showErrorMessage("Error running git: " + err.message);
            return;
          }

          const lines = stdout.split("\n").filter((l) => l.length >= 3);

          // Collect all files with their type
          type FileEntry = {
            path: string;
            type: "modified" | "untracked" | "deleted" | "added";
            isStaged: boolean;
          };
          const files: FileEntry[] = [];

          for (const line of lines) {
            const stagedFlag = line[0];
            const unstagedFlag = line[1];
            const file = line.slice(3);

            if (line.startsWith("??")) {
              files.push({ path: file, type: "untracked", isStaged: false });
            } else if (stagedFlag === "D") {
              files.push({ path: file, type: "deleted", isStaged: true });
            } else if (unstagedFlag === "D") {
              files.push({ path: file, type: "deleted", isStaged: false });
            } else if (stagedFlag === "A") {
              files.push({ path: file, type: "added", isStaged: true });
            } else if (stagedFlag === "M") {
              files.push({ path: file, type: "modified", isStaged: true });
            } else if (unstagedFlag === "M") {
              files.push({ path: file, type: "modified", isStaged: false });
            }
          }

          if (files.length === 0) {
            vscode.window.showInformationMessage("No changes.");
            return;
          }

          // Sort: staged files at the top, then all others by path
          // Ensure no duplicates in each section
          const stagedFiles = files
            .filter((f) => f.isStaged)
            .filter(
              (f, i, arr) => arr.findIndex((x) => x.path === f.path) === i
            )
            .sort((a, b) => a.path.localeCompare(b.path));
          // For other files, exclude those already in stagedFiles for the same type, but allow staged+modified to appear in both
          const otherFiles = files
            .filter((f) => !f.isStaged)
            .filter(
              (f, i, arr) =>
                arr.findIndex((x) => x.path === f.path && x.type === f.type) ===
                i
            )
            .sort((a, b) => a.path.localeCompare(b.path));

          // Color icons for each type
          // Use visually distinct icons for more color variety
          const typeIcon = (type: string) => {
            switch (type) {
              case "untracked":
                return "$(diff-added)"; // green plus
              case "modified":
                return "$(diff-modified)"; // yellow/orange dot
              case "deleted":
                return "$(diff-removed)"; // red minus
              case "added":
                return "$(diff-added)"; // green plus for new files
              default:
                return "";
            }
          };

          const typeLetter = (type: string) => {
            switch (type) {
              case "untracked":
                return "U";
              case "modified":
                return "M";
              case "deleted":
                return "D";
              case "added":
                return "A";
              default:
                return "?";
            }
          };

          const items: (vscode.QuickPickItem & { file?: FileEntry })[] = [];

          if (stagedFiles.length > 0) {
            items.push({
              label: "staged",
              kind: vscode.QuickPickItemKind.Separator,
            });
          }

          // Add staged files
          for (const f of stagedFiles) {
            let icon = typeIcon(f.type);
            // let letter = typeLetter(f.type);
            const fileName = f.path.split("/").pop() || f.path;
            const dirPath = f.path.split("/").slice(0, -1).join("/");
            const letter = typeLetter(f.type);
            items.push({
              label: `${icon} ${letter} — ${fileName}`,
              description: dirPath || ".",
              file: f,
            });
          }
          // Add separator if there are both staged and other files
          if (otherFiles.length > 0) {
            items.push({
              label: "unstaged",
              kind: vscode.QuickPickItemKind.Separator,
            });
          }
          // Add other files
          for (const f of otherFiles) {
            let icon = typeIcon(f.type);
            // let letter = typeLetter(f.type);
            const fileName = f.path.split("/").pop() || f.path;
            const dirPath = f.path.split("/").slice(0, -1).join("/");
            const letter = typeLetter(f.type);
            items.push({
              label: `${icon} ${letter} — ${fileName}`,
              description: dirPath || ".",
              file: f,
            });
          }

          const picks = await vscode.window.showQuickPick(items, {
            canPickMany: true,
            placeHolder: "Toggle staging for files",
          });

          if (!picks || picks.length === 0) {
            return;
          }

          // Process files sequentially to avoid git conflicts
          for (const pick of picks) {
            if (!pick.file) {
              continue; // Skip separator items
            }

            const filePath = pick.file.path;
            try {
              if (pick.file.isStaged) {
                await execAsync(`git reset HEAD "${filePath}"`, {
                  cwd: vscode.workspace.rootPath,
                });
                vscode.window.showInformationMessage(`Unstaged: ${filePath}`);
              } else {
                await execAsync(`git add "${filePath}"`, {
                  cwd: vscode.workspace.rootPath,
                });
                vscode.window.showInformationMessage(`Staged: ${filePath}`);
              }
            } catch (err: any) {
              const action = pick.file.isStaged ? "unstage" : "stage";
              console.error(`Failed to ${action}:`, err);
              vscode.window.showErrorMessage(
                `Failed to ${action}: ${filePath} - ${err.message || err}`
              );
            }
          }
        }
      );
    }
  );

  context.subscriptions.push(disposable);
}

export function deactivate() {}
