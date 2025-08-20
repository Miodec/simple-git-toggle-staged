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
            type: "modified" | "untracked" | "deleted" | "added" | "renamed";
            isStaged: boolean;
            oldPath?: string; // For renamed files
          };
          const files: FileEntry[] = [];

          for (const line of lines) {
            const stagedFlag = line[0];
            const unstagedFlag = line[1];
            const file = line.slice(3);

            if (line.startsWith("??")) {
              files.push({ path: file, type: "untracked", isStaged: false });
            } else if (stagedFlag === "R" || unstagedFlag === "R") {
              // Handle renamed files: "R100 old_name -> new_name"
              const renameParts = file.split(" -> ");
              if (renameParts.length === 2) {
                const oldPath = renameParts[0];
                const newPath = renameParts[1];
                const isStaged = stagedFlag === "R";
                files.push({ 
                  path: newPath, 
                  type: "renamed", 
                  isStaged: isStaged,
                  oldPath: oldPath
                });
              }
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
              case "renamed":
                return "$(diff-renamed)"; // rename icon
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
              case "renamed":
                return "R";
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
            const letter = typeLetter(f.type);
            
            let fileName: string;
            let dirPath: string;
            
            if (f.type === "renamed" && f.oldPath) {
              const oldFileName = f.oldPath.split("/").pop() || f.oldPath;
              const newFileName = f.path.split("/").pop() || f.path;
              fileName = `${oldFileName} → ${newFileName}`;
              dirPath = f.path.split("/").slice(0, -1).join("/");
            } else {
              fileName = f.path.split("/").pop() || f.path;
              dirPath = f.path.split("/").slice(0, -1).join("/");
            }
            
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
            const letter = typeLetter(f.type);
            
            let fileName: string;
            let dirPath: string;
            
            if (f.type === "renamed" && f.oldPath) {
              const oldFileName = f.oldPath.split("/").pop() || f.oldPath;
              const newFileName = f.path.split("/").pop() || f.path;
              fileName = `${oldFileName} → ${newFileName}`;
              dirPath = f.path.split("/").slice(0, -1).join("/");
            } else {
              fileName = f.path.split("/").pop() || f.path;
              dirPath = f.path.split("/").slice(0, -1).join("/");
            }
            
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

          // Separate files by operation type
          const filesToStage: string[] = [];
          const filesToUnstage: string[] = [];

          for (const pick of picks) {
            if (!pick.file) {
              continue; // Skip separator items
            }

            if (pick.file.isStaged) {
              if (pick.file.type === "renamed" && pick.file.oldPath) {
                // For renamed files, we need to unstage both the old path (deletion) and new path (addition)
                filesToUnstage.push(pick.file.oldPath);
                filesToUnstage.push(pick.file.path);
              } else {
                filesToUnstage.push(pick.file.path);
              }
            } else {
              filesToStage.push(pick.file.path);
            }
          }

          try {
            // Batch unstage files
            if (filesToUnstage.length > 0) {
              const quotedFiles = filesToUnstage.map((f) => `"${f}"`).join(" ");
              await execAsync(`git reset HEAD ${quotedFiles}`, {
                cwd: vscode.workspace.rootPath,
              });
              const fileText = filesToUnstage.length === 1 ? "file" : "files";
              vscode.window.showInformationMessage(
                `Unstaged ${filesToUnstage.length} ${fileText}`
              );
            }

            // Batch stage files
            if (filesToStage.length > 0) {
              const quotedFiles = filesToStage.map((f) => `"${f}"`).join(" ");
              await execAsync(`git add ${quotedFiles}`, {
                cwd: vscode.workspace.rootPath,
              });
              const fileText = filesToStage.length === 1 ? "file" : "files";
              vscode.window.showInformationMessage(
                `Staged ${filesToStage.length} ${fileText}`
              );
            }
          } catch (err: any) {
            console.error("Failed to process files:", err);
            vscode.window.showErrorMessage(
              `Failed to process files: ${err.message || err}`
            );
          }
        }
      );
    }
  );

  context.subscriptions.push(disposable);
}

export function deactivate() {}
