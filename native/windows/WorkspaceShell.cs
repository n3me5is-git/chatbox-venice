using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

// Only the packaged main process launches this broker. Arguments are owner-picked
// canonical directories. The command reaches the unprivileged child as script data.
internal static class WorkspaceShell
{
    private static readonly string[] Reserved = { ".chatbox", ".rag-collection" };
    private static readonly bool TraceEnabled = Environment.GetEnvironmentVariable("CHATBOX_WORKSPACE_BROKER_TRACE") == "1";
    private static volatile bool cancelled;

    private static int Main(string[] roots)
    {
        try
        {
            if (roots.Length < 1 || roots.Length > 5) throw new ArgumentException("Invalid workspace folder count.");
            string line = Console.ReadLine();
            if (line == null || line.Length > 56000) throw new ArgumentException("Invalid workspace command.");
            string command = new UTF8Encoding(false, true).GetString(Convert.FromBase64String(line));
            if (String.IsNullOrWhiteSpace(command) || command.Length > 10000) throw new ArgumentException("Invalid workspace command.");
            var cancelListener = new Thread(delegate() { Console.ReadLine(); cancelled = true; });
            cancelListener.IsBackground = true;
            cancelListener.Start();

            var directories = new List<SafeFileHandle>();
            try
            {
                foreach (string root in roots)
                {
                    if (!Path.IsPathRooted(root) || root.StartsWith(@"\\") || Path.GetPathRoot(root).Equals(root, StringComparison.OrdinalIgnoreCase))
                        throw new ArgumentException("Choose a local project directory.");
                    directories.Add(OpenForAttributes(root, 3));
                    foreach (string name in Reserved)
                    {
                        string hidden = Path.Combine(root, name);
                        if (Directory.Exists(hidden)) directories.Add(OpenForAttributes(hidden, 3));
                    }
                    ValidateTree(root);
                }
                Trace("Validated workspace folders");
                return Run(roots, command);
            }
            finally { foreach (var directory in directories) directory.Dispose(); }
        }
        catch (Exception failure)
        {
            Console.Error.WriteLine("Workspace shell: " + failure.Message);
            return 125;
        }
    }

    private static void ValidateTree(string root)
    {
        var pending = new Stack<string>();
        pending.Push(root);
        while (pending.Count != 0)
        {
            if (cancelled) throw new OperationCanceledException();
            string entry = pending.Pop();
            FileAttributes attributes = File.GetAttributes(entry);
            if ((attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Workspace shell folders cannot contain symbolic links or junctions.");
            if ((attributes & FileAttributes.Directory) != 0)
            {
                foreach (string member in Directory.EnumerateFileSystemEntries(entry)) pending.Push(member);
            }
            else
            {
                using (SafeFileHandle file = OpenForAttributes(entry, 7))
                {
                    FileInformation info;
                    Check(GetFileInformationByHandle(file, out info), "Inspect workspace file");
                    if (info.Links != 1) throw new IOException("Workspace shell folders cannot contain hard-linked files.");
                }
            }
        }
    }

    private static SafeFileHandle OpenForAttributes(string path, uint sharing)
    {
        const uint flags = 0x02200000;  // BACKUP_SEMANTICS | OPEN_REPARSE_POINT
        SafeFileHandle handle = CreateFile(path, 0x80, sharing, IntPtr.Zero, 3, flags, IntPtr.Zero);
        if (handle.IsInvalid)
        {
            int error = Marshal.GetLastWin32Error();
            handle.Dispose();
            throw new Win32Exception(error, "Unable to open the granted workspace path: " + path);
        }
        return handle;
    }

    private static int Run(string[] roots, string command)
    {
        string package = "Chatbox.Workspace." + Guid.NewGuid().ToString("N");
        IntPtr packageSid;
        Marshal.ThrowExceptionForHR(CreateAppContainerProfile(package, "Chatbox workspace command", "Temporary isolated shell", IntPtr.Zero, 0, out packageSid));
        Trace("Created the temporary Windows profile");
        var sid = new SecurityIdentifier(packageSid);
        var touched = new List<string>();
        var reservedAcl = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            foreach (string root in roots)
            {
                foreach (string name in Reserved)
                {
                    if (cancelled) return 125;
                    string privateDirectory = Path.Combine(root, name);
                    if (File.Exists(privateDirectory)) throw new IOException("A reserved workspace location is not a directory.");
                    if (!Directory.Exists(privateDirectory)) continue;
                    var acl = Directory.GetAccessControl(privateDirectory, AccessControlSections.Access);
                    if (acl.AreAccessRulesProtected) continue;
                    // Stop inheritance here before granting the workspace. A
                    // deny ACE alone is insufficient for inherited file access.
                    reservedAcl.Add(privateDirectory, acl.GetSecurityDescriptorSddlForm(AccessControlSections.Access));
                    acl.SetAccessRuleProtection(true, true);
                    Directory.SetAccessControl(privateDirectory, acl);
                }
                var grant = Directory.GetAccessControl(root, AccessControlSections.Access);
                grant.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.Modify,
                    InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
                touched.Add(root);
                Directory.SetAccessControl(root, grant);
            }
            if (cancelled) return 125;
            Trace("Applied temporary folder permissions");
            return ExecutePowerShell(roots, command, sid);
        }
        finally
        {
            bool cleaned = true;
            for (int i = touched.Count - 1; i >= 0; i--)
            {
                try
                {
                    string root = touched[i];
                    var acl = Directory.GetAccessControl(root, AccessControlSections.Access);
                    acl.PurgeAccessRules(sid);
                    Directory.SetAccessControl(root, acl);
                }
                catch (Exception) { cleaned = false; }
            }
            foreach (var item in reservedAcl)
            {
                try
                {
                    var acl = Directory.GetAccessControl(item.Key, AccessControlSections.Access);
                    acl.SetSecurityDescriptorSddlForm(item.Value, AccessControlSections.Access);
                    Directory.SetAccessControl(item.Key, acl);
                }
                catch (Exception) { cleaned = false; }
            }
            int removed = DeleteAppContainerProfile(package);
            Trace("Restored folder permissions and removed the temporary profile");
            FreeSid(packageSid);
            if (!cleaned || removed < 0)
                throw new IOException("Windows could not remove all temporary workspace permissions.");
        }
    }

    private static int ExecutePowerShell(string[] roots, string command, SecurityIdentifier isolationSid)
    {
        string system = Environment.SystemDirectory;
        string windows = Path.GetDirectoryName(system);
        string shell = Path.Combine(system, @"WindowsPowerShell\v1.0\powershell.exe");
        IntPtr profilePointer;
        Marshal.ThrowExceptionForHR(GetAppContainerFolderPath(isolationSid.Value, out profilePointer));
        string profile = Marshal.PtrToStringUni(profilePointer);
        Marshal.FreeCoTaskMem(profilePointer);
        string temp = Path.Combine(profile, "Temp");
        Directory.CreateDirectory(temp);
        string prefix = "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; "
            + "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $OutputEncoding=[Console]::OutputEncoding; "
            + "[Environment]::CurrentDirectory=$env:CHATBOX_WORKSPACE; "
            + "$state=$ExecutionContext.SessionState; $fileSystem=$state.Provider.GetOne('FileSystem'); "
            + "$null=$state.Drive.New([System.Management.Automation.PSDriveInfo]::new('Project',$fileSystem,$env:CHATBOX_WORKSPACE,'Linked project',$null),'Global'); "
            + "$null=$state.Path.SetLocation('Project:\\');\r\n";
        for (int i = 1; i < roots.Length; i++)
            prefix += "$null=$state.Drive.New([System.Management.Automation.PSDriveInfo]::new('Extra" + i + "',$fileSystem,$env:CHATBOX_EXTRA_" + i + ",'Granted folder',$null),'Global');\r\n";
        // Load the installed signed assemblies directly when a restricted
        // user profile cannot enumerate the system PowerShell module manifests.
        prefix += "foreach($module in @('Management','Utility')){ try { "
            + "$assembly=[Reflection.Assembly]::Load('Microsoft.PowerShell.Commands.'+$module+', Version=3.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35'); "
            + "Import-Module -Assembly $assembly -ErrorAction Stop } catch {} }; "
            + "Remove-Variable state,fileSystem,module,assembly -ErrorAction SilentlyContinue;\r\n";
        string encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(prefix + command + "\r\nif(-not $?) { exit 1 }"));
        var environment = new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase) {
            { "SystemRoot", windows }, { "WINDIR", windows }, { "ComSpec", Path.Combine(system, "cmd.exe") },
            { "PATH", BuildSearchPath(roots, system, Path.GetDirectoryName(shell)) },
            { "PSModulePath", Path.Combine(Path.GetDirectoryName(shell), "Modules") },
            { "CHATBOX_WORKSPACE", roots[0] }, { "LOCALAPPDATA", profile }, { "USERPROFILE", profile },
            { "TEMP", temp }, { "TMP", temp },
        };
        for (int i = 1; i < roots.Length; i++) environment.Add("CHATBOX_EXTRA_" + i, roots[i]);
        var block = new StringBuilder();
        foreach (var entry in environment) block.Append(entry.Key).Append('=').Append(entry.Value).Append('\0');
        block.Append('\0');
        IntPtr env = Marshal.StringToHGlobalUni(block.ToString());
        var security = new SecurityAttributes { Size = Marshal.SizeOf(typeof(SecurityAttributes)), Inherit = true };
        IntPtr securityPointer = Save(security);
        IntPtr size = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
        IntPtr attributes = Marshal.AllocHGlobal(size);
        var sidBytes = new byte[isolationSid.BinaryLength];
        isolationSid.GetBinaryForm(sidBytes, 0);
        IntPtr sid = Marshal.AllocHGlobal(sidBytes.Length);
        Marshal.Copy(sidBytes, 0, sid, sidBytes.Length);
        IntPtr capabilities = Save(new SecurityCapabilities { Sid = sid });
        IntPtr handles = Marshal.AllocHGlobal(3 * IntPtr.Size);
        IntPtr job = IntPtr.Zero;
        ProcessInformation process = new ProcessInformation();
        bool attributesReady = false;
        try
        {
            using (SafeFileHandle input = CreateFile("NUL", 0x80000000, 3, securityPointer, 3, 0, IntPtr.Zero))
            {
                Check(!input.IsInvalid, "Open isolated stdin");
                var output = GetStdHandle(-11);
                var error = GetStdHandle(-12);
                Check(SetHandleInformation(output, 1, 1) && SetHandleInformation(error, 1, 1), "Prepare output pipes");
                Marshal.Copy(new[] { input.DangerousGetHandle(), output, error }, 0, handles, 3);
                Check(InitializeProcThreadAttributeList(attributes, 2, 0, ref size), "Prepare AppContainer launch");
                attributesReady = true;
                SetAttribute(attributes, 0x20009, capabilities, Marshal.SizeOf(typeof(SecurityCapabilities)));
                SetAttribute(attributes, 0x20002, handles, 3 * IntPtr.Size);
                var startup = new StartupEx {
                    Start = new Startup { Size = Marshal.SizeOf(typeof(StartupEx)), Flags = 0x100, Input = input.DangerousGetHandle(), Output = output, Error = error },
                    Attributes = attributes
                };
                job = CreateJobObject(IntPtr.Zero, null);
                Check(job != IntPtr.Zero, "Create workspace child-process job");
                var limits = new JobLimits { Basic = new BasicLimits { Flags = 0x2008, ActiveProcessLimit = 64 } };
                Check(SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(JobLimits))), "Limit workspace child-process job");
                if (cancelled) return 125;
                const uint flags = 0x08080404;  // NO_WINDOW | EXTENDED_STARTUPINFO | UNICODE_ENVIRONMENT | SUSPENDED
                Check(CreateProcess(shell, new StringBuilder("\"" + shell + "\" -NoLogo -NoProfile -NonInteractive -EncodedCommand " + encoded),
                    IntPtr.Zero, IntPtr.Zero, true, flags, env, roots[0], ref startup, out process), "Launch PowerShell in Windows AppContainer");
                Trace("Created the Windows PowerShell process");
                Check(AssignProcessToJobObject(job, process.Process), "Isolate the PowerShell process tree");
                Check(ResumeThread(process.Thread) != UInt32.MaxValue, "Start isolated PowerShell");
                Trace("Started PowerShell inside its process job");
                int start = Environment.TickCount;
                while (WaitForSingleObject(process.Process, 200) == 258)
                {
                    if (!cancelled && unchecked(Environment.TickCount - start) < 120000) continue;
                    Check(TerminateJobObject(job, 125), "Stop isolated PowerShell");
                    return 125;
                }
                uint exitCode;
                Check(GetExitCodeProcess(process.Process, out exitCode), "Read PowerShell exit code");
                return unchecked((int)exitCode);
            }
        }
        finally
        {
            if (process.Process != IntPtr.Zero) { TerminateProcess(process.Process, 125); CloseHandle(process.Process); }
            if (process.Thread != IntPtr.Zero) CloseHandle(process.Thread);
            if (job != IntPtr.Zero) CloseHandle(job); // KILL_ON_JOB_CLOSE also terminates surviving descendants.
            if (attributesReady) DeleteProcThreadAttributeList(attributes);
            foreach (var memory in new[] { env, securityPointer, attributes, capabilities, handles, sid }) Marshal.FreeHGlobal(memory);
        }
    }

    private static string BuildSearchPath(string[] roots, string system, string shellFolder)
    {
        var allowed = new List<string>(roots);
        foreach (string variable in new[] { "ProgramFiles", "ProgramW6432", "ProgramFiles(x86)" })
        {
            string directory = Environment.GetEnvironmentVariable(variable);
            if (!String.IsNullOrEmpty(directory)) allowed.Add(directory);
        }
        var search = new List<string> { system, shellFolder };
        foreach (string raw in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            string value = raw.Trim().Trim('"');
            if (!Path.IsPathRooted(value) || value.StartsWith(@"\\") || value.Length < 3 || value[1] != ':' || value[2] != '\\') continue;
            string directory;
            try { directory = Path.GetFullPath(value); }
            catch (Exception) { continue; }
            if (allowed.Exists(root => directory.Equals(root, StringComparison.OrdinalIgnoreCase) ||
                directory.StartsWith(root.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase))) search.Add(directory);
        }
        return String.Join(";", search);
    }

    private static IntPtr Save(object value)
    {
        IntPtr pointer = Marshal.AllocHGlobal(Marshal.SizeOf(value));
        Marshal.StructureToPtr(value, pointer, false);
        return pointer;
    }
    private static void Trace(string message)
    {
        if (TraceEnabled) Console.Error.WriteLine(message);
    }
    private static void Check(bool success, string operation)
    {
        if (success) return;
        int error = Marshal.GetLastWin32Error();
        throw new Win32Exception(error, operation + ": " + new Win32Exception(error).Message);
    }
    private static void SetAttribute(IntPtr list, int key, IntPtr value, int size)
    {
        Check(UpdateProcThreadAttribute(list, 0, new IntPtr(key), value, new IntPtr(size), IntPtr.Zero, IntPtr.Zero), "Set sandbox launch attribute");
    }

    [StructLayout(LayoutKind.Sequential)] private struct SecurityCapabilities { public IntPtr Sid, Capabilities; public uint Count, Reserved; }
    [StructLayout(LayoutKind.Sequential)] private struct SecurityAttributes { public int Size; public IntPtr Descriptor; [MarshalAs(UnmanagedType.Bool)] public bool Inherit; }
    [StructLayout(LayoutKind.Sequential)] private struct Startup { public int Size; public IntPtr Reserved, Desktop, Title; public int X, Y, W, H, XC, YC, Fill, Flags; public short Show, Reserved2; public IntPtr Extra, Input, Output, Error; }
    [StructLayout(LayoutKind.Sequential)] private struct StartupEx { public Startup Start; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] private struct ProcessInformation { public IntPtr Process, Thread; public uint Id, ThreadId; }
    [StructLayout(LayoutKind.Sequential)] private struct BasicLimits { public long ProcessTime, JobTime; public uint Flags; public UIntPtr MinSet, MaxSet; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
    [StructLayout(LayoutKind.Sequential)] private struct JobLimits { public BasicLimits Basic; public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes; public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory; }
    [StructLayout(LayoutKind.Sequential)] private struct FileInformation { public uint Attributes; public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written; public uint Volume, HighSize, LowSize, Links, HighIndex, LowIndex; }

    [DllImport("kernel32", SetLastError=true)] private static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport("kernel32", SetLastError=true)] private static extern bool UpdateProcThreadAttribute(IntPtr list,int flags,IntPtr key,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
    [DllImport("kernel32")] private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] private static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref StartupEx s,out ProcessInformation p);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] private static extern SafeFileHandle CreateFile(string path,uint access,uint share,IntPtr sa,uint disposition,uint flags,IntPtr template);
    [DllImport("kernel32", SetLastError=true)] private static extern bool GetFileInformationByHandle(SafeFileHandle h,out FileInformation info);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] private static extern IntPtr CreateJobObject(IntPtr sa,string name);
    [DllImport("kernel32", SetLastError=true)] private static extern bool SetInformationJobObject(IntPtr job,int kind,ref JobLimits limits,uint size);
    [DllImport("kernel32", SetLastError=true)] private static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
    [DllImport("kernel32", SetLastError=true)] private static extern bool TerminateJobObject(IntPtr job,uint status);
    [DllImport("kernel32")] private static extern bool TerminateProcess(IntPtr process,uint status);
    [DllImport("kernel32", SetLastError=true)] private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32")] private static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
    [DllImport("kernel32", SetLastError=true)] private static extern bool GetExitCodeProcess(IntPtr handle,out uint status);
    [DllImport("kernel32")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32")] private static extern IntPtr GetStdHandle(int stream);
    [DllImport("kernel32", SetLastError=true)] private static extern bool SetHandleInformation(IntPtr handle,int mask,int flags);
    [DllImport("userenv", CharSet=CharSet.Unicode)] private static extern int CreateAppContainerProfile(string name,string title,string doc,IntPtr caps,uint count,out IntPtr sid);
    [DllImport("userenv", CharSet=CharSet.Unicode)] private static extern int GetAppContainerFolderPath(string sid,out IntPtr path);
    [DllImport("userenv", CharSet=CharSet.Unicode)] private static extern int DeleteAppContainerProfile(string name);
    [DllImport("advapi32")] private static extern IntPtr FreeSid(IntPtr sid);
}
