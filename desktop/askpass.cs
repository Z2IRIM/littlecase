using System;
using System.Drawing;
using System.Text;
using System.Windows.Forms;

// The OpenSSH child reads one answer from its private stdout pipe. Nothing is saved.
static class LittleCasePrompt {
    [STAThread]
    static int Main(string[] args) {
        // OpenSSH invokes this before authentication. Return no trusted keys on stdout.
        if (args.Length == 4 && args[0] == "--candidate") {
            if (args[1] == "HOSTNAME" && args[2] == "ssh-ed25519" &&
                System.Text.RegularExpressions.Regex.IsMatch(args[3], @"^[A-Za-z0-9+/=]{68}$")) {
                var key = Encoding.ASCII.GetBytes("LC_CANDIDATE " + args[3] + "\n");
                using (var error = Console.OpenStandardError()) error.Write(key,0,key.Length);
            }
            return 0;
        }
        if (args.Length == 0 || args[0].IndexOf("password", StringComparison.OrdinalIgnoreCase) < 0)
            return 1;
        Application.EnableVisualStyles();
        using (var dialog = new Form {
            Text = "LittleCase · SSH", ClientSize = new Size(355,147),
            StartPosition = FormStartPosition.CenterScreen, TopMost = true,
            FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false,
            Font = SystemFonts.MessageBoxFont
        }) {
            var input = new TextBox { Left = 18, Top = 51, Width = 319, UseSystemPasswordChar = true };
            var ok = new Button { Text = "连接", DialogResult = DialogResult.OK, Left = 253, Top = 98, Width = 84, Height = 31 };
            var cancel = new Button { Text = "取消", DialogResult = DialogResult.Cancel, Left = 158, Top = 98, Width = 84, Height = 31 };
            dialog.Controls.Add(new Label {Text = "SSH 登录密码，仅供本次连接使用", Top = 19, Left = 18, AutoSize = true});
            dialog.Controls.Add(input);
            dialog.Controls.Add(ok);
            dialog.Controls.Add(cancel);
            dialog.AcceptButton = ok;
            dialog.CancelButton = cancel;
            if (dialog.ShowDialog()!=DialogResult.OK || input.Text.Length==0) return 1;
            var bytes = Encoding.UTF8.GetBytes(input.Text + "\n");
            using (var output = Console.OpenStandardOutput()) output.Write(bytes,0,bytes.Length);
            Array.Clear(bytes,0,bytes.Length);
            return 0;
        }
    }
}
