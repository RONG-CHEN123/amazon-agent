using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("亚马逊 Agent 工作台")]
[assembly: AssemblyVersion("1.9.0.0")]
[assembly: AssemblyFileVersion("1.9.0.0")]

internal sealed class LaunchItem
{
    public readonly string Label, Detail, FileName;
    public LaunchItem(string label, string detail, string fileName)
    {
        Label = label;
        Detail = detail;
        FileName = fileName;
    }

    public ProcessStartInfo StartInfo(string outputDirectory)
    {
        if (FileName == "--image-agent")
            return new ProcessStartInfo(Application.ExecutablePath, FileName) { WorkingDirectory = outputDirectory, UseShellExecute = true };
        var target = Path.Combine(outputDirectory, FileName);
        if (!File.Exists(target)) throw new FileNotFoundException("找不到启动文件 " + FileName);
        return new ProcessStartInfo(target) { WorkingDirectory = outputDirectory, UseShellExecute = true };
    }
}

internal sealed class Workbench : Form
{
    private static readonly Color Ink = Color.FromArgb(20, 39, 53);
    private static readonly Color Muted = Color.FromArgb(64, 84, 96);
    private static readonly Color Background = Color.FromArgb(241, 246, 247);
    private static readonly Color Teal = Color.FromArgb(0, 101, 97);
    private static readonly Color Border = Color.FromArgb(204, 219, 224);
    private static readonly LaunchItem Profit = new LaunchItem("利润 Agent", "查看单品利润与头程运费", Path.Combine("单品利润", "美国站单品利润.html"));
    private static readonly LaunchItem DailyPicks = new LaunchItem("每日选品复审", "粘贴 Dot 推荐，让选品 Agent 逐项核实", null);
    private static readonly LaunchItem Ideas = new LaunchItem("我的选品想法", "记录选品偏好、要求和排除条件", null);
    private static readonly LaunchItem PicksFolder = new LaunchItem("打开选品文件夹", "打开今天的选品 Excel 所在文件夹", null);
    private static readonly LaunchItem[] Items = {
        new LaunchItem("启动团队协作", "一次派任务，让多个 Agent 接力交付", "启动团队.cmd"),
        new LaunchItem("分析广告 CSV", "选择本机报表，查看花费、销售额、ACOS 和 ROAS", null),
        Profit,
        new LaunchItem("选品 Agent", "调研需求、竞争和选品机会", "1-选品智能体.cmd"),
        new LaunchItem("广告 Agent", "复核表现，找出优先排查的活动", "2-广告智能体.cmd"),
        new LaunchItem("Listing Agent", "检查商品页、起草标题和五点", "3-Listing智能体.cmd"),
        new LaunchItem("出图 Agent", "查看选品自动出图、审核记录和 Excel", "--image-agent"),
        new LaunchItem("开发 Agent", "修改工具、实现功能和修复问题", "4-开发智能体.cmd"),
        new LaunchItem("测试 Agent", "复现问题、检查改动和验收", "5-测试智能体.cmd"),
        DailyPicks, Ideas, PicksFolder
    };

    private readonly List<ActionButton> buttons = new List<ActionButton>();
    private readonly Label status;
    private readonly string outputDirectory;
    private bool sevenDayBusy;
    private readonly Func<string> verifyReviewDate;

    public Workbench(string outputDirectory, Func<ProcessStartInfo, Task> start, Func<string> selectCsv, Func<string> verifyReviewDate = null)
    {
        this.outputDirectory = outputDirectory;
        this.verifyReviewDate = verifyReviewDate;
        Text = "亚马逊 Agent 工作台";
        Font = new Font("Microsoft YaHei UI", 10F);
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96F, 96F);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(856, Math.Min(673, Screen.PrimaryScreen.WorkingArea.Height - 60));
        MinimumSize = new Size(700, 400);
        AutoScroll = true;
        BackColor = Background;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);

        var layout = new TableLayoutPanel {
            Dock = DockStyle.Fill, Padding = new Padding(28, 23, 28, 16),
            MinimumSize = new Size(665, 661), ColumnCount = 1, RowCount = 9
        };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        foreach (int height in new[] { 90, 95, 31, 93, 31, 93, 31, 93, 28 })
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
        Controls.Add(layout);

        var header = new Panel { Dock = DockStyle.Fill, BackColor = Ink, Margin = new Padding(0, 0, 0, 14) };
        var title = LabelFor("亚马逊 Agent 工作台", 22, Color.White, true);
        title.Location = new Point(20, 12);
        var subtitle = LabelFor("美国站    /    团队任务、广告、店铺和利润分析", 10, Color.FromArgb(197, 227, 226), false);
        subtitle.Location = new Point(22, 52);
        header.Controls.Add(title);
        header.Controls.Add(subtitle);
        layout.Controls.Add(header, 0, 0);

        layout.Controls.Add(ButtonsFor(start, selectCsv, 0, 4), 0, 1);
        layout.Controls.Add(Section("每日选品"), 0, 2);
        layout.Controls.Add(ButtonsFor(start, selectCsv, 10, 3), 0, 3);
        layout.Controls.Add(Section("店铺运营"), 0, 4);
        layout.Controls.Add(ButtonsFor(start, selectCsv, 4, 4), 0, 5);
        layout.Controls.Add(Section("开发与验收"), 0, 6);
        layout.Controls.Add(ButtonsFor(start, selectCsv, 8, 2), 0, 7);
        status = LabelFor("选择一个入口开始", 9, Muted, false);
        status.Dock = DockStyle.Fill;
        status.TextAlign = ContentAlignment.MiddleLeft;
        layout.Controls.Add(status, 0, 8);
        ActiveControl = buttons[0];
    }

    private static Label LabelFor(string text, int size, Color color, bool bold)
    {
        return new Label {
            Text = text, AutoSize = true, ForeColor = color,
            Font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular)
        };
    }

    private static Label Section(string label)
    {
        var heading = LabelFor(label, 12, Ink, true);
        heading.Dock = DockStyle.Fill;
        heading.TextAlign = ContentAlignment.MiddleLeft;
        return heading;
    }

    private Control ButtonsFor(Func<ProcessStartInfo, Task> start, Func<string> selectCsv, int first, int count)
    {
        var row = new TableLayoutPanel { Dock = DockStyle.Fill, Margin = Padding.Empty, ColumnCount = count, RowCount = 1 };
        row.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        for (int index = 0; index < count; index++)
        {
            row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F / count));
            var item = Items[first + index];
            var button = new ActionButton(item, first == 0 && index == 0) {
                Dock = DockStyle.Fill, Margin = new Padding(0, 0, index < count - 1 ? 12 : 0, 6)
            };
            button.Click += async delegate { await Open(item, start, selectCsv ?? ChooseCsv); };
            buttons.Add(button);
            row.Controls.Add(button, index, 0);
        }
        return row;
    }

    private string ChooseCsv()
    {
        using (var picker = new OpenFileDialog {
            Title = "选择美国站广告 CSV 报表",
            Filter = "CSV 广告报表 (*.csv)|*.csv",
            InitialDirectory = Path.GetFullPath(Path.Combine(outputDirectory, "../ads-mvp/examples"))
        }) return picker.ShowDialog(this) == DialogResult.OK ? picker.FileName : null;
    }

    private ProcessStartInfo CsvStartInfo(string csv)
    {
        var script = Path.GetFullPath(Path.Combine(outputDirectory, "../scripts/Open-AdsCsv.ps1"));
        if (!File.Exists(script)) throw new FileNotFoundException("找不到广告分析脚本。");
        var shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
        var args = "-NoProfile -STA -ExecutionPolicy RemoteSigned -File \"" + script + "\" -CsvPath \"" + csv + "\"";
        return new ProcessStartInfo(shell, args) {
            WorkingDirectory = outputDirectory, UseShellExecute = false,
            CreateNoWindow = true, RedirectStandardError = true, StandardErrorEncoding = Encoding.UTF8
        };
    }

    private async Task Open(LaunchItem item, Func<ProcessStartInfo, Task> start, Func<string> selectCsv)
    {
        try
        {
            if (item == DailyPicks || item == Ideas || item == PicksFolder)
            {
                string picks = Path.GetFullPath(Path.Combine(outputDirectory, "../data/每日选品"));
                string ideas = Path.Combine(picks, "我的选品想法.txt");
                string reportDay = DateTime.Today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                string reports = Path.GetFullPath(Path.Combine(outputDirectory, "../选品", reportDay));
                if (verifyReviewDate == null)
                {
                    Directory.CreateDirectory(item == PicksFolder ? reports : picks);
                    if (item != PicksFolder && !File.Exists(ideas))
                    {
                        try { using (var writer = new StreamWriter(new FileStream(ideas, FileMode.CreateNew, FileAccess.Write, FileShare.Read), new UTF8Encoding(true))) { writer.Write(""); } }
                        catch (IOException) { if (!File.Exists(ideas)) throw; }
                    }
                }
                if (item == DailyPicks)
                {
                    string day = verifyReviewDate == null ? ChooseReview(picks) : verifyReviewDate();
                    if (day == null) return;
                    string runtime = Path.GetFullPath(Path.Combine(outputDirectory, "../scripts/agent-runtime.cjs"));
                    if (!File.Exists(runtime)) throw new FileNotFoundException("找不到团队启动器。");
                    var launch = new ProcessStartInfo(FindNode(), "\"" + runtime + "\" interactive team --daily-picks " + day) {
                        WorkingDirectory = Path.GetDirectoryName(Path.GetDirectoryName(runtime)), UseShellExecute = true
                    };
                    await start(launch);
                    status.Text = "已打开 " + day + " 选品复审，请在团队窗口查看进度。";
                }
                else
                {
                    var launch = item == Ideas
                        ? new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "notepad.exe"), "\"" + ideas + "\"")
                        : new ProcessStartInfo(reports);
                    launch.UseShellExecute = true;
                    await start(launch);
                    status.Text = "已打开" + item.Label.Replace("打开", "") + "。";
                }
                return;
            }
            if (item.FileName == null)
            {
                string csv = selectCsv();
                if (csv == null) return;
                status.Text = "正在分析 " + Path.GetFileName(csv) + "…";
                await start(CsvStartInfo(csv));
                status.Text = "报告已生成，请在记事本查看。";
                return;
            }
            await start(item.StartInfo(outputDirectory));
            status.Text = "已打开 " + item.Label + "。请在新窗口继续。";
        }
        catch (Exception error)
        {
            status.Text = "打开失败。";
            MessageBox.Show(this, error.Message, item.Label, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    private string ChooseReview(string picks)
    {
        using (var dialog = new Form {
            Text = "每日选品复审", StartPosition = FormStartPosition.CenterParent, Font = Font,
            ClientSize = new Size(595, 442), MinimumSize = new Size(440, 330),
            ShowInTaskbar = false, MinimizeBox = false, MaximizeBox = false
        })
        {
            var panel = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), ColumnCount = 1, RowCount = 5 };
            foreach (int height in new[] { 25, 34, 50 }) panel.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
            panel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 46));
            var date = new DateTimePicker { Format = DateTimePickerFormat.Custom, CustomFormat = "yyyy-MM-dd", Value = DateTime.Today, Width = 170 };
            var hint = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft };
            var input = new TextBox { Dock = DockStyle.Fill, Multiline = true, AcceptsReturn = true, ScrollBars = ScrollBars.Vertical, MaxLength = 0 };
            var begin = new Button { Text = "开始复审", AutoSize = true };
            var cancel = new Button { Text = "取消", DialogResult = DialogResult.Cancel, AutoSize = true };
            var actions = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(0, 6, 0, 0) };
            actions.Controls.Add(begin); actions.Controls.Add(cancel);
            panel.Controls.Add(new Label { Text = "推荐日期", AutoSize = true });
            panel.Controls.Add(date); panel.Controls.Add(hint); panel.Controls.Add(input); panel.Controls.Add(actions);
            dialog.Controls.Add(panel);
            dialog.CancelButton = cancel;
            Func<string> day = () => date.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            Func<string> source = () => Path.Combine(picks, day(), "Dot推荐.txt");
            Action refresh = () => { hint.Text = File.Exists(source())
                ? "该日期已有 Dot 原文。留空可直接复审原文，粘贴不同内容时可选择是否替换。"
                : "请粘贴该日期 Dot 推荐的完整原文，保留候选、链接和推荐理由。"; };
            date.ValueChanged += delegate { refresh(); };
            refresh();
            begin.Click += delegate {
                try
                {
                    if (SaveReview(source(), input.Text, () => MessageBox.Show(dialog,
                        "该日期已有不同的推荐原文。选“是”替换并开始，选“否”使用原文，或取消返回编辑。",
                        "保留或替换原文", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2)))
                        dialog.DialogResult = DialogResult.OK;
                }
                catch (Exception error) { MessageBox.Show(dialog, error.Message, "无法开始复审", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
            };
            return dialog.ShowDialog(this) == DialogResult.OK ? day() : null;
        }
    }

    internal static bool SaveReview(string source, string text, Func<DialogResult> replace)
    {
        var folder = Path.GetDirectoryName(source);
        Directory.CreateDirectory(folder);
        using (new FileStream(source + ".lock", FileMode.OpenOrCreate, FileAccess.Write, FileShare.None, 4096, FileOptions.DeleteOnClose))
        {
            bool exists = File.Exists(source);
            string saved = exists ? File.ReadAllText(source, Encoding.UTF8) : "";
            if (String.IsNullOrWhiteSpace(text))
            {
                if (!String.IsNullOrWhiteSpace(saved)) return true;
                throw new IOException("请粘贴 Dot 推荐原文。");
            }
            if (exists && text == saved) return true;
            if (!String.IsNullOrWhiteSpace(saved))
            {
                DialogResult choice = replace();
                if (choice != DialogResult.Yes) return choice == DialogResult.No;
            }
            string pending = Path.Combine(folder, "." + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                File.WriteAllText(pending, text, new UTF8Encoding(true));
                if (exists) File.Replace(pending, source, null);
                else File.Move(pending, source);
            }
            finally { if (File.Exists(pending)) File.Delete(pending); }
            return true;
        }
    }

    internal static string FindNode()
    {
        var candidates = new List<string> {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"nodejs\node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), @".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe")
        };
        foreach (string entry in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
        {
            string folder = entry.Trim().Trim('"');
            if (folder.Length > 0 && Path.IsPathRooted(folder))
                candidates.Add(Path.Combine(folder, "node.exe"));
        }
        string node = candidates.Find(File.Exists);
        if (node == null) throw new FileNotFoundException("找不到 Node.js，请安装 Node.js 或打开 Codex 检查运行环境。");
        return node;
    }

    private static async Task StartProcess(ProcessStartInfo info)
    {
        using (var process = Process.Start(info))
        {
            if (!info.RedirectStandardError) return;
            var output = info.RedirectStandardOutput ? process.StandardOutput.ReadToEndAsync() : null;
            var error = await process.StandardError.ReadToEndAsync();
            await Task.Run(() => process.WaitForExit());
            if (process.ExitCode != 0)
                throw new InvalidOperationException(error.Trim().Length == 0 ? "分析失败，请检查数据来源。" : error.Trim());
            if (output != null)
            {
                var lines = (await output).TrimEnd().Split('\n');
                string report = lines[lines.Length - 1].Trim();
                if (report.Length < 3 || report[1] != ':' || (report[2] != '\\' && report[2] != '/') ||
                    !String.Equals(Path.GetExtension(report), ".txt", StringComparison.OrdinalIgnoreCase) || !File.Exists(report))
                    throw new IOException("分析结束，但找不到生成的本地文本报告。");
                using (Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "notepad.exe"), "\"" + report + "\"") {
                    UseShellExecute = false
                })) { }
            }
        }
    }

    private sealed class ActionButton : Button
    {
        private readonly LaunchItem item;
        private readonly bool primary;
        private readonly Font titleFont = new Font("Microsoft YaHei UI", 13, FontStyle.Bold);
        private readonly Font detailFont = new Font("Microsoft YaHei UI", 9);
        private bool hovered;

        public void VerifyClick() { OnClick(EventArgs.Empty); }

        public ActionButton(LaunchItem item, bool primary)
        {
            this.item = item;
            this.primary = primary;
            Text = item.Label;
            AccessibleName = item.Label;
            AccessibleDescription = item.Detail;
            Cursor = Cursors.Hand;
            FlatStyle = FlatStyle.Flat;
            FlatAppearance.BorderSize = 0;
        }

        protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hovered = true; Invalidate(); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hovered = false; Invalidate(); }
        protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
        protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }

        protected override void OnPaint(PaintEventArgs e)
        {
            Color fill = primary ? (hovered ? Color.FromArgb(0, 81, 78) : Teal)
                : (hovered ? Color.FromArgb(230, 244, 243) : Color.White);
            e.Graphics.Clear(fill);
            var bounds = new Rectangle(0, 0, Width - 1, Height - 1);
            using (var pen = new Pen(Focused ? (primary ? Color.White : Teal) : (primary ? Teal : Border))) {
                e.Graphics.DrawRectangle(pen, bounds);
                if (Focused) e.Graphics.DrawRectangle(pen, Rectangle.Inflate(bounds, -3, -3));
            }

            float scale = e.Graphics.DpiX / 96F;
            int inset = (int)(16 * scale);
            var titleBox = new Rectangle(inset, (int)(14 * scale), Width - 3 * inset, (int)(27 * scale));
            var detailBox = new Rectangle(inset, (int)(48 * scale), Width - 2 * inset, Height - (int)(52 * scale));
            TextRenderer.DrawText(e.Graphics, item.Label, titleFont, titleBox, primary ? Color.White : Ink,
                TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
            TextRenderer.DrawText(e.Graphics, item.Detail, detailFont, detailBox,
                primary ? Color.FromArgb(220, 246, 243) : Muted, TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak);
            var arrowBox = new Rectangle(Width - 2 * inset, titleBox.Top, inset, titleBox.Height);
            TextRenderer.DrawText(e.Graphics, "↗", detailFont, arrowBox, primary ? Color.White : Teal,
                TextFormatFlags.Right | TextFormatFlags.VerticalCenter);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) { titleFont.Dispose(); detailFont.Dispose(); }
            base.Dispose(disposing);
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var directory = AppDomain.CurrentDomain.BaseDirectory;
        if (args.Length == 1 && args[0] == "--image-agent")
        {
            Application.Run(new ImageAgentPanel(directory));
            return 0;
        }
        if (args.Length == 2 && args[0] == "--verify-launchers")
        {
            // Exercise the same button handlers and shell-start definitions without opening sessions.
            foreach (var item in Items) if (item.FileName != null && item.FileName != "--image-agent" && !File.Exists(Path.Combine(directory, item.FileName))) return 2;
            if (!File.Exists(Path.Combine(directory, "../scripts/agent-runtime.cjs"))) return 2;
            var routes = new List<string>();
            using (var app = new Workbench(directory, info => {
                routes.Add(String.IsNullOrEmpty(info.Arguments) ? Path.GetFileName(info.FileName) : info.Arguments);
                return Task.FromResult(0);
            }, () => Path.GetFullPath(Path.Combine(directory, "../ads-mvp/examples/demo.csv")), () => "2000-01-02"))
                foreach (var button in app.buttons) button.VerifyClick();
            if (routes.Count != Items.Length) return 1;
            File.WriteAllLines(args[1], routes);
            return 0;
        }
        Application.Run(new Workbench(directory, StartProcess, null));
        return 0;
    }
}
