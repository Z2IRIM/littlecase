using System;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Collections.Generic;

// Run only this installed helper. Never start an executable or a script from the ZIP during extraction.
static class InstallUpdate {
    // Require a signed digest, a fresh staging folder and regular, non-aliased Windows paths.
    static void Extract(string path, string hash, string stage) {
        using (var source = File.OpenRead(path))
        using (var sha = SHA256.Create()) {
            if (BitConverter.ToString(sha.ComputeHash(source)).Replace("-", "").ToLowerInvariant() != hash)
                throw new InvalidDataException();
            source.Position = 0;
            using (var zip = new ZipArchive(source, ZipArchiveMode.Read)) {
                long total = 0;
                foreach (var entry in zip.Entries) {
                    if (entry.FullName == "Install-LittleCase.ps1") continue;
                    if (!entry.FullName.StartsWith("LittleCase/", StringComparison.Ordinal))
                        throw new InvalidDataException();
                    string name = entry.FullName.Substring("LittleCase/".Length).TrimEnd('/');
                    if (name.Length == 0) continue;
                    foreach (string part in name.Split('/')) {
                        if (!Regex.IsMatch(part, @"\A[A-Za-z0-9_@+.-][A-Za-z0-9_@+. -]*\z") || part.EndsWith(".") ||
                            part.EndsWith(" ") || Regex.IsMatch(part, @"^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)", RegexOptions.IgnoreCase))
                            throw new InvalidDataException();
                    }
                    if (entry.FullName.EndsWith("/")) continue;
                    if (entry.Length > 1073741824L - total) throw new InvalidDataException();
                    total += entry.Length;
                    var file = Path.Combine(stage, name);
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    using (var input = entry.Open())
                    using (var output = new FileStream(file, FileMode.CreateNew, FileAccess.Write)) {
                        input.CopyTo(output);
                        if (entry.Length != output.Length) throw new InvalidDataException();
                    }
                }
            }
        }
    }

    // Commit a complete version beside its predecessor. No existing install can be overwritten.
    static int Main(string[] args) {
        if (args.Length != 4 || !Regex.IsMatch(args[1], @"\A\d+\.\d+\.\d+\z")) return 1;
        var folder = Path.GetFullPath(args[3]);
        var target = Path.Combine(folder, args[1]);
        var stage = Path.Combine(folder, ".new-" + Guid.NewGuid().ToString("N"));
        try {
            if (Directory.Exists(target)) return 2;
            Directory.CreateDirectory(stage);
            Extract(args[0], args[2], stage);
            var meta = File.ReadAllText(Path.Combine(stage, @"resources\app\package.json"));
            var manifest = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(meta);
            if ((string)manifest["name"] != "littlecase-desktop" || (string)manifest["version"] != args[1] ||
                (string)manifest["main"] != "desktop/main.mjs" || !File.Exists(Path.Combine(stage, "LittleCase.exe")))
                throw new InvalidDataException();
            Directory.Move(stage, target);
            return 0;
        } catch {
            return 1;
        } finally {
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
        }
    }
}
