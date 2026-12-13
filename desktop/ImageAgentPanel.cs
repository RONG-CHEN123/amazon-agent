using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class ImageAgentPanel : Form
{
    private readonly string project, output, studio;
    private readonly TextBox productName = new TextBox();
    private readonly TextBox photoPath = new TextBox();
    private readonly ComboBox drafts = Choices(), jobs = Choices();
    private readonly Label status = new Label();
    private readonly TabControl tabs = new TabControl();
    private bool busy;

    private sealed class Entry
    {
        public string Label, File, Key, Date, State, Detail;
        public override string ToString() { return Label; }
    }

    private static ComboBox Choices()
    {
        return new ComboBox { Dock = DockStyle.Top, DropDownStyle = ComboBoxStyle.DropDownList };
    }

    public ImageAgentPanel(string outputs)
    {
        project = Directory.GetParent(outputs.TrimEnd(Path.DirectorySeparatorChar)).FullName;
        output = Path.Combine(outputs, "出图");
        studio = Path.GetFullPath(Path.Combine(project, "../亚马逊AI出图助手"));
        Text = "出图 Agent";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Microsoft YaHei UI", 10F);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(635, 358);
        MinimumSize = new Size(560, 380);
        Padding = new Padding(14);
        tabs.Dock = DockStyle.Fill;
        status.Dock = DockStyle.Bottom;
        status.Height = 42;
        status.TextAlign = ContentAlignment.MiddleLeft;
        Controls.Add(tabs);
        Controls.Add(status);

        var review = Page("选品出图与交付");
        Add(review, Caption("选品通过后，自动按 1688 款式图制作美国站七图。"));
        Add(review, Caption("出图任务"));
        Add(review, jobs);
        jobs.SelectedIndexChanged += delegate {
            var row = jobs.SelectedItem as Entry;
            if (row != null) status.Text = row.Detail ?? "";
        };
        var actions = Actions(review);
        Button(actions, "打开七图 Excel", () => OpenWorkbook());
        Button(actions, "继续制作或复审", () => ResumeSelected());
        Button(actions, "刷新", () => RefreshJobs());

        var start = Page("手动添加照片");
        Add(start, Caption("产品名称"));
        Add(start, productName);
        Add(start, Caption("产品实拍"));
        Add(start, photoPath);
        var pick = Actions(start);
        Button(pick, "选择文件夹", () => {
            using (var dialog = new FolderBrowserDialog { Description = "选择这个产品的实拍照片文件夹" })
                if (dialog.ShowDialog(this) == DialogResult.OK) photoPath.Text = dialog.SelectedPath;
        });
        Button(pick, "选择一张照片", () => {
            using (var dialog = new OpenFileDialog { Filter = "图片|*.jpg;*.jpeg;*.png;*.webp", Title = "选择产品实拍" })
                if (dialog.ShowDialog(this) == DialogResult.OK) photoPath.Text = dialog.FileName;
        });
        var startButton = Button(Actions(start), "开始竞品参考与七图制作", null);
        startButton.Click += async delegate {
            string name = productName.Text.Trim(), photos = photoPath.Text.Trim().Trim('"');
            if (name.Length == 0 || (!Directory.Exists(photos) && !File.Exists(photos))) {
                status.Text = "请填写产品名称，并选择一个已有的实拍文件夹或一张照片。"; return;
            }
            await CreateTask("create", name, Path.GetFullPath(photos));
        };

        var draft = Page("导入已有草稿");
        Add(draft, Caption("亚马逊出图助手中的产品项目"));
        Add(draft, drafts);
        var draftActions = Actions(draft);
        var import = Button(draftActions, "导入草稿并审核", null);
        import.Click += async delegate {
            var selected = drafts.SelectedItem as Entry;
            if (selected == null) { status.Text = "未找到可导入的项目。可以从实拍开始。"; return; }
            await CreateTask("import", selected.File);
        };
        Button(draftActions, "刷新", () => RefreshDrafts());
        tabs.SelectedIndexChanged += delegate {
            try {
                if (tabs.SelectedIndex == 0) RefreshJobs();
                if (tabs.SelectedIndex == 1) status.Text = "";
                if (tabs.SelectedIndex == 2) RefreshDrafts();
            } catch (Exception ex) { ShowError(ex); }
        };
        var refreshTimer = new System.Windows.Forms.Timer { Interval = 15000 };
        refreshTimer.Tick += delegate { if (!busy && tabs.SelectedIndex == 0) RefreshJobs(); };
        Shown += delegate { RefreshJobs(); refreshTimer.Start(); };
        FormClosed += delegate { refreshTimer.Dispose(); };
    }

    private TableLayoutPanel Page(string title)
    {
        var page = new TabPage(title) { AutoScroll = true };
        var form = new TableLayoutPanel { AutoSize = true, Dock = DockStyle.Top, Padding = new Padding(14), ColumnCount = 1 };
        form.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        page.Controls.Add(form);
        tabs.TabPages.Add(page);
        return form;
    }

    private static Label Caption(string text) { return new Label { Text = text, AutoSize = true }; }
    private static void Add(TableLayoutPanel layout, Control control)
    {
        control.Dock = DockStyle.Top;
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.Controls.Add(control, 0, layout.RowCount++);
    }
    private static FlowLayoutPanel Actions(TableLayoutPanel layout)
    {
        var row = new FlowLayoutPanel { AutoSize = true };
        Add(layout, row);
        return row;
    }
    private Button Button(FlowLayoutPanel parent, string text, Action action)
    {
        var button = new Button { Text = text, AutoSize = true, Padding = new Padding(5, 3, 5, 3) };
        if (action != null) button.Click += delegate {
            try { action(); } catch (Exception ex) { ShowError(ex); }
        };
        parent.Controls.Add(button);
        return button;
    }
    private void ShowError(Exception error)
    {
        status.Text = "请检查提示后重试。";
        MessageBox.Show(this, error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    private static void Populate(ComboBox box, IEnumerable<Entry> entries)
    {
        var previous = box.SelectedItem as Entry;
        box.Items.Clear();
        foreach (var entry in entries) {
            box.Items.Add(entry);
            if (previous != null && (entry.Key != null ? entry.Key == previous.Key : entry.File == previous.File)) box.SelectedItem = entry;
        }
        if (box.Items.Count > 0 && box.SelectedIndex < 0) box.SelectedIndex = 0;
    }

    private void RefreshJobs()
    {
        var entries = new List<Entry>();
        string issue = null;
        try {
            string data = RunQueue("list");
            var rows = new JavaScriptSerializer().Deserialize<Dictionary<string,string>[]>(data);
            foreach (var row in rows) {
                var key = Get(row, "key");
                entries.Add(new Entry { Label = Get(row, "product") + "  ·  " + Get(row, "status"),
                    State = Get(row, "status"), Key = key, Date = Get(row, "date"),
                    File = Get(row, "taskFile"), Detail = Get(row, "detail") });
            }
            if (entries.Any(e => e.State == "排队中")) {
                var wake = Node("selection-image-queue.cjs", "wake");
                wake.UseShellExecute = false;
                wake.CreateNoWindow = true;
                using (Process.Start(wake)) { }
            }
        } catch (Exception ex) { issue = "选品队列暂时无法读取：" + ex.Message; }
        if (Directory.Exists(output))
            foreach (var dir in new DirectoryInfo(output).GetDirectories().OrderByDescending(d => d.LastWriteTimeUtc))
            {
                if (dir.Name.StartsWith(".")) continue;
                var file = Path.Combine(dir.FullName, "任务.json");
                var book = Path.Combine(dir.FullName, "七图审核.xlsx");
                if (File.Exists(file) && !entries.Any(e => String.Equals(e.File,file,StringComparison.OrdinalIgnoreCase)))
                    entries.Add(new Entry { Label = dir.Name + (File.Exists(book) ? "  ·  已导出" : "  ·  制作中"), File = file });
            }
        Populate(jobs, entries);
        status.Text = issue ?? ((jobs.SelectedItem as Entry) ?? new Entry()).Detail ??
            (entries.Any(e => e.Key != null) ? "" : "等待选品 Agent 交接已选中的商品和 1688 款式图。");
    }

    private static string Get(Dictionary<string,string> row, string key)
    {
        string value;
        return row.TryGetValue(key, out value) ? value : null;
    }

    private string RunQueue(params string[] args)
    {
        var command = Node("selection-image-queue.cjs", args);
        command.UseShellExecute = false;
        command.CreateNoWindow = true;
        command.RedirectStandardOutput = command.RedirectStandardError = true;
        command.StandardOutputEncoding = command.StandardErrorEncoding = Encoding.UTF8;
        using (var process = Process.Start(command)) {
            var stdout = process.StandardOutput.ReadToEndAsync();
            var stderr = process.StandardError.ReadToEndAsync();
            process.WaitForExit();
            if (process.ExitCode != 0) throw new IOException(stderr.Result.Trim());
            return stdout.Result.Trim();
        }
    }

    private async void ResumeSelected()
    {
        if (busy) return;
        var entry = jobs.SelectedItem as Entry;
        if (entry == null) { status.Text = "等待选品 Agent 交接任务。"; return; }
        busy = true;
        tabs.Enabled = false;
        try {
            if (entry.Key == null) { StartReview(entry.File); return; }
            if (entry.State == "已交付") { OpenWorkbook(); return; }
            if (entry.State == "制作中" || entry.State == "排队中" || entry.State == "已撤回") {
                status.Text = entry.Detail ?? entry.State; return;
            }
            await Task.Run(() => RunQueue("retry", entry.Date, entry.Key));
            RefreshJobs();
        } catch (Exception ex) { ShowError(ex); }
        finally { tabs.Enabled = true; busy = false; }
    }

    private void RefreshDrafts()
    {
        var entries = new List<Entry>();
        string projects = Path.Combine(studio, "data", "projects");
        var json = new JavaScriptSerializer();
        if (Directory.Exists(projects))
            foreach (var dir in new DirectoryInfo(projects).GetDirectories().OrderByDescending(d => d.LastWriteTimeUtc))
            {
                var file = Path.Combine(dir.FullName, "project.json");
                if (!File.Exists(file)) continue;
                string label = dir.Name;
                try {
                    var doc = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file));
                    if (doc != null && doc.ContainsKey("name")) label = Convert.ToString(doc["name"]);
                } catch (ArgumentException) { } catch (InvalidOperationException) { } catch (IOException) { }
                entries.Add(new Entry { Label = label + "  ·  " + File.GetLastWriteTime(file).ToString("yyyy-MM-dd HH:mm") + "  ·  " + dir.Name.Substring(0, Math.Min(8, dir.Name.Length)), File = file });
            }
        Populate(drafts, entries);
        status.Text = drafts.Items.Count == 0 ? "没有找到本机出图助手项目。可以从实拍开始。" : "";
    }

    private static string Selected(ComboBox box, string hint)
    {
        var entry = box.SelectedItem as Entry;
        if (entry == null) throw new InvalidOperationException(hint);
        return entry.File;
    }

    private void OpenWorkbook()
    {
        var entry = jobs.SelectedItem as Entry;
        if (entry != null && entry.Key != null && entry.State != "已交付")
            throw new InvalidOperationException(entry.Detail ?? "此任务还没有通过审核的交付工作簿。");
        var task = Selected(jobs, "请先选择出图任务。");
        if (String.IsNullOrWhiteSpace(task)) throw new InvalidOperationException("此选品尚未交接可用的 1688 款式图。");
        var book = Path.Combine(Path.GetDirectoryName(task), "七图审核.xlsx");
        if (!File.Exists(book)) throw new FileNotFoundException("此任务还没有交付 Excel。点击“继续制作或复审”查看进度。");
        using (Process.Start(new ProcessStartInfo(book) { UseShellExecute = true })) { }
        status.Text = "已打开七图审核工作簿。";
    }

    // Windows CommandLineToArgvW quoting, including a trailing backslash in a selected path.
    private static string Quote(string argument)
    {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in argument) {
            if (c == '\\') { slashes++; continue; }
            result.Append('\\', c == '"' ? slashes * 2 + 1 : slashes).Append(c);
            slashes = 0;
        }
        return result.Append('\\', slashes * 2).Append('"').ToString();
    }

    private ProcessStartInfo Node(string script, params string[] args)
    {
        var file = Path.Combine(project, "scripts", script);
        if (!File.Exists(file)) throw new FileNotFoundException("缺少工作台组件 " + script);
        var all = new[] { file }.Concat(args).Select(Quote);
        return new ProcessStartInfo(Workbench.FindNode(), String.Join(" ", all)) { WorkingDirectory = project };
    }

    private async Task CreateTask(params string[] args)
    {
        if (busy) return;
        busy = true;
        tabs.Enabled = false;
        status.Text = "正在整理实拍与草稿…";
        try
        {
            var start = Node("image-agent.cjs", args);
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.RedirectStandardError = start.RedirectStandardOutput = true;
            start.StandardErrorEncoding = start.StandardOutputEncoding = Encoding.UTF8;
            using (var process = Process.Start(start))
            {
                var outputTask = process.StandardOutput.ReadToEndAsync();
                var error = await process.StandardError.ReadToEndAsync();
                var task = (await outputTask).Trim();
                await Task.Run(() => process.WaitForExit());
                if (process.ExitCode != 0) throw new IOException(error.Trim().Length > 0 ? error.Trim() : "无法创建任务。");
                if (!Path.IsPathRooted(task) || !File.Exists(task)) throw new IOException("找不到刚刚创建的任务文件。");
                tabs.SelectedIndex = 0;
                foreach (Entry entry in jobs.Items)
                    if (String.Equals(entry.File, task, StringComparison.OrdinalIgnoreCase)) { jobs.SelectedItem = entry; break; }
                StartReview(task);
            }
        }
        catch (Exception ex) { ShowError(ex); }
        finally { tabs.Enabled = true; busy = false; }
    }

    private void StartReview(string task)
    {
        if (!File.Exists(task)) throw new FileNotFoundException("找不到出图任务文件。");
        var start = Node("agent-runtime.cjs", "interactive", "team", "--image-review", task);
        start.UseShellExecute = true;
        using (Process.Start(start)) { }
        status.Text = "已打开出图 Agent，请在任务窗口查看制作和复审进度。";
    }
}
