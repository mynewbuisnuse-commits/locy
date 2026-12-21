// LOCY — this app was made by Abalayla (Ammar)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

namespace LocyInstaller
{
    internal static class Program
    {
        private const string AppName = "LOCY";
        private const string ExeName = "LOCY.exe";

        [STAThread]
        private static int Main(string[] args)
        {
            try { Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false); } catch { }
            string mode = "install";
            string dirArg = null;
            foreach (var a in args)
            {
                var l = (a ?? "").ToLowerInvariant();
                if (l == "/s" || l == "/silent" || l == "/verysilent") mode = "silent";
                else if (l.StartsWith("/d=")) dirArg = a.Substring(3).Trim('"');
                else if (l == "/uninstall") mode = "uninstall";
            }

            string installDir = string.IsNullOrEmpty(dirArg)
                ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", AppName)
                : dirArg;

            if (mode == "uninstall") return Uninstall(installDir);

            var form = new ProgressForm(mode == "silent");
            form.Text = "Installing LOCY";
            form.Show();
            try
            {
                Install(installDir, mode == "silent", form);
                form.Finish("LOCY is installed.");
                if (mode != "silent")
                    MessageBox.Show("LOCY has been installed.\n\nYou can launch it from the desktop shortcut.", "LOCY", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
            catch (Exception ex)
            {
                try
                {
                    string logDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LOCY");
                    Directory.CreateDirectory(logDir);
                    File.AppendAllText(Path.Combine(logDir, "install.log"),
                        DateTime.Now.ToString("o") + " FAILED " + ex + Environment.NewLine);
                }
                catch { }
                form.Finish("Install failed.");
                if (mode != "silent")
                    MessageBox.Show("Install failed:\n" + ex.Message, "LOCY Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }

        private static void Install(string installDir, bool silent, IProgress progress)
        {
            Directory.CreateDirectory(installDir);
            var payload = OpenPayload();
            if (payload == null) throw new InvalidOperationException("Embedded payload not found.");

            var entries = new List<string>();
            long totalBytes = 0;
            foreach (var e in payload.Entries)
            {
                if (string.IsNullOrEmpty(e.Name)) continue;
                entries.Add(e.FullName);
                totalBytes += e.Length;
            }

            long doneBytes = 0;
            int doneFiles = 0;
            var stray = new List<string>();

            foreach (var e in payload.Entries)
            {
                if (string.IsNullOrEmpty(e.Name)) continue;
                string rel = e.FullName.Replace('/', Path.DirectorySeparatorChar);
                string dest = Path.Combine(installDir, rel);
                string dir = Path.GetDirectoryName(dest);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

                stray.Add(dest);
                using (var input = e.Open())
                using (var output = new FileStream(dest, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    var buf = new byte[1024 * 1024];
                    int n;
                    while ((n = input.Read(buf, 0, buf.Length)) > 0) output.Write(buf, 0, n);
                }
                doneBytes += e.Length;
                doneFiles++;
                progress.Report(totalBytes > 0 ? (int)(100L * doneBytes / totalBytes) : 0,
                    "Installing... " + doneFiles + " / " + entries.Count + " files");
            }
            payload.Dispose();

            Verify(installDir);
            CreateShortcuts(installDir);
            WriteUninstaller(installDir);
            progress.Report(100, "Done.");
        }

        private static ZipArchive OpenPayload()
        {
            var self = Assembly.GetExecutingAssembly().Location;
            if (string.IsNullOrEmpty(self) || !File.Exists(self)) return null;
            var fs = new FileStream(self, FileMode.Open, FileAccess.Read, FileShare.Read);
            long len = fs.Length;
            const int tail = 65536;
            long start = Math.Max(0, len - tail);
            var buf = new byte[len - start > int.MaxValue ? int.MaxValue : (int)(len - start)];
            fs.Position = start;
            int read = 0;
            while (read < buf.Length)
            {
                int n = fs.Read(buf, read, buf.Length - read);
                if (n <= 0) break;
                read += n;
            }
            int eocd = -1;
            for (int i = read - 22; i >= 0; i--)
            {
                if (buf[i] == 0x50 && buf[i + 1] == 0x4B && buf[i + 2] == 0x05 && buf[i + 3] == 0x06) { eocd = i; break; }
            }
            if (eocd < 0) { fs.Dispose(); return null; }
            uint cdSize = BitConverter.ToUInt32(buf, eocd + 12);
            uint cdRelOffset = BitConverter.ToUInt32(buf, eocd + 16);
            long zipStart = FindFirstZipHeader(fs, len);
            long expectedCd = zipStart + cdRelOffset;
            long actualCd = len - 22 - (buf.Length - (eocd + 22)) - 0;
            long eocdAbs = start + eocd;
            long cdAbs = eocdAbs - cdSize;
            if (cdAbs != expectedCd)
            {
                zipStart = cdAbs - cdRelOffset;
            }
            fs.Position = zipStart;
            return new ZipArchive(new BoundedReadStream(fs, zipStart, len - zipStart), ZipArchiveMode.Read, false);
        }

        private static long FindFirstZipHeader(FileStream fs, long len)
        {
            const long chunk = 1024 * 1024;
            var buf = new byte[chunk + 4];
            long pos = 65536;
            while (pos < len)
            {
                fs.Position = pos;
                int want = (int)Math.Min(buf.Length, len - pos);
                int read = 0;
                while (read < want)
                {
                    int n = fs.Read(buf, read, want - read);
                    if (n <= 0) break;
                    read += n;
                }
                if (read <= 0) break;
                for (int i = 0; i + 3 < read; i++)
                {
                    if (buf[i] == 0x50 && buf[i + 1] == 0x4B && buf[i + 2] == 0x03 && buf[i + 3] == 0x04)
                        return pos + i;
                }
                pos += chunk;
            }
            return 65536;
        }

        private static void Verify(string installDir)
        {
            string[] required =
            {
                "LOCY.exe",
                @"resources\app.asar",
                @"resources\llama\win-cpu-x64\llama-server.exe",
                @"resources\llama\win-vulkan-x64\llama-server.exe",
                @"resources\llama\win-cpu-x64\MSVCP140.dll",
                @"resources\llama\win-cpu-x64\VCRUNTIME140.dll",
                @"resources\llama\win-cpu-x64\VCRUNTIME140_1.dll",
                @"resources\llama\win-vulkan-x64\MSVCP140.dll",
                @"resources\llama\win-vulkan-x64\VCRUNTIME140.dll",
                @"resources\llama\win-vulkan-x64\VCRUNTIME140_1.dll",
                @"resources\llama\win-vulkan-x64\vulkan-1.dll",
                @"resources\models\layla-llm-silver-Q4_K_M.gguf",
                @"resources\models\mmproj-LFM3-VL-2B-Q8_0.gguf",
                @"resources\models\Qwen3-Embedding-0.6B-Q8_0.gguf",
                @"resources\tesseract-bin\tesseract.exe",
                @"resources\tesseract-bin\VCRUNTIME140.dll",
                @"resources\poppler-bin\pdftoppm.exe",
                @"resources\poppler-bin\vcruntime140.dll",
                @"resources\tessdata\eng.traineddata",
                @"resources\tessdata\ara.traineddata",
                @"resources\app.asar.unpacked\node_modules\tesseract.js\src\worker-script\node\index.js",
                @"resources\app.asar.unpacked\node_modules\tesseract.js-core\tesseract-core-simd-lstm.js",
                @"resources\app.asar.unpacked\node_modules\@napi-rs\canvas-win32-x64-msvc\skia.win32-x64-msvc.node",
            };
            var missing = new List<string>();
            foreach (var r in required)
                if (!File.Exists(Path.Combine(installDir, r))) missing.Add(r);
            if (missing.Count > 0)
                throw new InvalidOperationException("Install incomplete. Missing:\n" + string.Join("\n", missing.ToArray()));
        }

        private static void CreateShortcuts(string installDir)
        {
            string exe = Path.Combine(installDir, ExeName);
            string icon = exe;
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string startMenu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "LOCY.lnk");
            MakeShortcut(Path.Combine(desktop, "LOCY.lnk"), exe, installDir, icon);
            MakeShortcut(startMenu, exe, installDir, icon);
        }

        private static void MakeShortcut(string linkPath, string target, string workDir, string iconPath)
        {
            try
            {
                var t = Type.GetTypeFromProgID("WScript.Shell");
                if (t == null) return;
                dynamic shell = Activator.CreateInstance(t);
                var sc = shell.CreateShortcut(linkPath);
                sc.TargetPath = target;
                sc.WorkingDirectory = workDir;
                sc.IconLocation = iconPath + ",0";
                sc.Description = "LOCY";
                sc.Save();
            }
            catch {  }
        }

        private static void WriteUninstaller(string installDir)
        {
            try
            {
                string self = Assembly.GetExecutingAssembly().Location;
                string dst = Path.Combine(installDir, "Uninstall.exe");
                if (!string.Equals(self, dst, StringComparison.OrdinalIgnoreCase))
                    File.Copy(self, dst, true);
            }
            catch { }
        }

        private static int Uninstall(string installDir)
        {
            try
            {
                string desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "LOCY.lnk");
                string startMenu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "LOCY.lnk");
                if (File.Exists(desktop)) File.Delete(desktop);
                if (File.Exists(startMenu)) File.Delete(startMenu);
                string tmp = Path.Combine(Path.GetTempPath(), "locy-cleanup-" + Guid.NewGuid().ToString("N") + ".bat");
                string self = Assembly.GetExecutingAssembly().Location;
                string bat = "@echo off\r\ntimeout /t 2 /nobreak >nul\r\nrmdir /s /q \"" + installDir + "\"\r\ndel /f /q \"" + self + "\"\r\ndel /f /q \"%~f0\"\r\n";
                File.WriteAllText(tmp, bat);
                Process.Start(new ProcessStartInfo(tmp) { WindowStyle = ProcessWindowStyle.Hidden, CreateNoWindow = true });
                return 0;
            }
            catch
            {
                return 1;
            }
        }
    }

    internal sealed class BoundedReadStream : Stream
    {
        private readonly FileStream _inner;
        private readonly long _start;
        private readonly long _length;
        private long _pos;

        public BoundedReadStream(FileStream inner, long start, long length)
        {
            _inner = inner; _start = start; _length = length; _pos = 0;
        }

        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return _length; } }
        public override long Position
        {
            get { return _pos; }
            set { Seek(value, SeekOrigin.Begin); }
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            long remain = _length - _pos;
            if (remain <= 0) return 0;
            if (count > remain) count = (int)remain;
            _inner.Position = _start + _pos;
            int n = _inner.Read(buffer, offset, count);
            _pos += n;
            return n;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            long target;
            if (origin == SeekOrigin.Begin) target = offset;
            else if (origin == SeekOrigin.Current) target = _pos + offset;
            else target = _length + offset;
            if (target < 0) target = 0;
            if (target > _length) target = _length;
            _pos = target;
            return _pos;
        }

        public override void Flush() { }
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
        protected override void Dispose(bool disposing)
        {
            if (disposing) _inner.Dispose();
            base.Dispose(disposing);
        }
    }

    internal interface IProgress
    {
        void Report(int percent, string text);
    }

    internal sealed class ProgressForm : Form, IProgress
    {
        private readonly ProgressBar _bar;
        private readonly Label _label;
        private readonly bool _silent;

        public ProgressForm(bool silent)
        {
            _silent = silent;
            Width = 420; Height = 150;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false; MinimizeBox = false; ControlBox = !silent;
            StartPosition = FormStartPosition.CenterScreen;
            ShowInTaskbar = !silent;
            _label = new Label { Left = 16, Top = 16, Width = 380, Text = "Installing LOCY..." };
            _bar = new ProgressBar { Left = 16, Top = 52, Width = 380, Height = 22, Minimum = 0, Maximum = 100 };
            Controls.Add(_label); Controls.Add(_bar);
            if (silent) { Visible = false; Opacity = 0; }
        }

        public void Report(int percent, string text)
        {
            if (_silent) return;
            try
            {
                if (InvokeRequired) { BeginInvoke(new Action(delegate { Report(percent, text); })); return; }
                _bar.Value = Math.Max(0, Math.Min(100, percent));
                _label.Text = text;
            }
            catch { }
        }

        public void Finish(string text)
        {
            if (_silent) return;
            try
            {
                if (InvokeRequired) { BeginInvoke(new Action(delegate { Finish(text); })); return; }
                _label.Text = text;
                _bar.Value = 100;
                Close();
            }
            catch { }
        }
    }
}
