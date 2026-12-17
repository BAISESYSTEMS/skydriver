using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Windows.Automation;
using System.Web.Script.Serialization;

// No focus changes, keyboard events or pointer coordinates. Bind a capability
// to this app instance, top-level window, control and current caption.
class WindowActions {
  public class Request { public string kind, process, window, control, text; }
  static JavaScriptSerializer json = new JavaScriptSerializer();
  static string Hash(string s) {
    using(var sha = SHA256.Create())
      return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(s))).Replace("-", "");
  }
  static string Id(AutomationElement e) {
    var id = e.GetRuntimeId();
    if (id == null || id.Length == 0) throw new InvalidOperationException();
    return String.Join(".", id);
  }
  static string WindowId(AutomationElement root, Process p) {
    return Hash(p.Id + ":" + p.StartTime.Ticks + ":" + root.Current.NativeWindowHandle + ":" + Id(root));
  }
  static string Key(AutomationElement node, string window, string name, string kind) {
    return Hash(window + ":" + Id(node) + ":" + kind + ":" + name);
  }
  static bool Eligible(AutomationElement e) {
    var c = e.Current;
    return c.IsEnabled && !c.IsOffscreen && !c.IsPassword;
  }
  static object Run(Request request) {
    var rows = new List<object>();
    var roots = AutomationElement.RootElement.FindAll(TreeScope.Children, Condition.TrueCondition);
    var watch = Stopwatch.StartNew();
    foreach(AutomationElement root in roots) {
      if (watch.ElapsedMilliseconds > 3200 || rows.Count >= 5) break;
      bool matched = false;
      try {
        using (var proc = Process.GetProcessById(root.Current.ProcessId)) {
          if (!String.Equals(proc.ProcessName, request.process, StringComparison.OrdinalIgnoreCase) ||
              !Eligible(root) || root.Current.ControlType != ControlType.Window) continue;
          string win = WindowId(root, proc);
          if (request.kind != "inspect" && request.window != win) continue;
          matched = true;
          var controls = new List<object>();
          var nodes = root.FindAll(TreeScope.Descendants, new OrCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Button),
            new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit)));
          foreach (AutomationElement node in nodes) {
            if (watch.ElapsedMilliseconds > 3400 || controls.Count >= 72) break;
            if (!Eligible(node)) continue;
            bool edit = node.Current.ControlType == ControlType.Edit;
            string name = node.Current.Name;
            if (String.IsNullOrWhiteSpace(name) || name.Length > 96) continue;
            string kind = edit ? "fill" : "invoke";
            string id = Key(node, win, name, kind);
            if (request.kind != "inspect" && (request.control != id || request.kind != kind)) continue;
            object pattern;
            if (!node.TryGetCurrentPattern(edit ? ValuePattern.Pattern : InvokePattern.Pattern, out pattern)) continue;
            if (edit && (((ValuePattern)pattern).Current.IsReadOnly ||
              !String.IsNullOrEmpty(((ValuePattern)pattern).Current.Value))) continue;
            if (request.kind == "inspect") {
              controls.Add(new {id, name, kind});
              continue;
            }
            if (!Eligible(root) || !Eligible(node) || WindowId(root,proc) != win ||
                Key(node,win,node.Current.Name,kind) != id) throw new InvalidOperationException();
            if (edit) {
              var field = (ValuePattern)pattern;
              if (String.IsNullOrEmpty(request.text) || !String.IsNullOrEmpty(field.Current.Value))
                throw new InvalidOperationException();
              field.SetValue(request.text);
            } else ((InvokePattern)pattern).Invoke();
            return new {sent=true};
          }
          if (request.kind == "inspect") rows.Add(new {window=win, title=root.Current.Name, controls});
        }
      } catch {
        // Never retry after an uncertain invocation.
        if (matched && request.kind != "inspect") throw;
      }
    }
    if (request.kind != "inspect") throw new InvalidOperationException();
    return rows;
  }
  [MTAThread]
  static int Main() {
    try {
      using(var input = new StreamReader(Console.OpenStandardInput(),Encoding.UTF8)) {
        var request = json.Deserialize<Request>(input.ReadToEnd());
        var data = json.Serialize(Run(request));
        using(var output = new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)))
          output.Write(data);
      }
      return 0;
    } catch { return 1; }
  }
}
