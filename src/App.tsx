import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, LogOut } from 'lucide-react';
import { useAuth } from './auth/useAuth';
import { ROLE_LABEL, classesFor } from './auth/users';
import { setAuditActor } from './lib/audit';
import { ActivityLog } from './components/ActivityLog';
import { ConfirmDialog } from './components/ConfirmDialog';
import { Header } from './components/Header';
import { HeadteacherView } from './components/HeadteacherView';
import { LoginScreen } from './components/LoginScreen';
import { StaffModal } from './components/StaffModal';
import { ManageModal } from './components/ManageModal';
import { MenuDrawer, type Panel } from './components/MenuDrawer';
import { SettingsModal } from './components/SettingsModal';
import { SheetViewer } from './components/SheetViewer';
import { StudentsModal } from './components/StudentProfile';
import type { ReadingPreset } from './components/ReadingCheck';
import { ToastView } from './components/Toast';
import { VoiceHub } from './components/VoiceHub';
import { useShikshaStore } from './store/useShikshaStore';
import { REPORTS_TAB, SMS_TAB, type Workbook } from './types';

const PANEL_TITLE: Record<Panel, string> = { sheet: 'Live register', sms: 'Parent messages', reports: 'Reports' };

export default function App() {
  const store = useShikshaStore();
  const auth = useAuth();
  const user = auth.user;
  const isHead = user?.role === 'headteacher';
  const [staffOpen, setStaffOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  // Every logged action is attributed to whoever is logged in right now.
  if (user) setAuditActor(user.name, ROLE_LABEL[user.role]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manageTab, setManageTab] = useState<'students' | 'classes' | null>(null);
  const [pendingUpload, setPendingUpload] = useState<Workbook | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [headteacherOpen, setHeadteacherOpen] = useState(false);
  /** Students modal: undefined = closed, null = the list, a name = that student's profile. */
  const [profile, setProfile] = useState<string | null | undefined>(undefined);
  const [readingRequest, setReadingRequest] = useState<(ReadingPreset & { nonce: number }) | null>(null);

  // Global keyboard shortcuts: Ctrl/Cmd+M opens Manage, Ctrl/Cmd+Z (outside text inputs) undoes last commit.
  const { undoLast } = store;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setManageTab((t) => (t ? null : 'students'));
      } else if (e.key.toLowerCase() === 'z' && !e.shiftKey && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        e.preventDefault();
        undoLast();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undoLast]);

  const { readWorkbookFile, setActiveTab, workbook } = store;
  const handleUpload = useCallback(
    async (file: File) => {
      const wb = await readWorkbookFile(file);
      if (wb) setPendingUpload(wb);
    },
    [readWorkbookFile],
  );

  const openPanel = useCallback(
    (p: Panel) => {
      setActiveTab(p === 'sms' ? SMS_TAB : p === 'reports' ? REPORTS_TAB : (workbook.sheets[0]?.name ?? SMS_TAB));
      setPanel(p);
    },
    [setActiveTab, workbook.sheets],
  );

  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const closeManage = useCallback(() => setManageTab(null), []);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const cancelUpload = useCallback(() => setPendingUpload(null), []);
  const cancelReset = useCallback(() => setConfirmReset(false), []);
  const requestReset = useCallback(() => setConfirmReset(true), []);
  const queuedSms = store.smsQueue.filter((m) => m.status === 'Queued').length;

  // Role-based access: scope the store to this user's classes and stamp their name on commits.
  const { setClassScope, setActor, switchClass, activeClassLabel, classList } = store;
  const allowed = user ? classesFor(user, classList.map((c) => c.label)) : [];
  const allowedKey = allowed.join('|');
  useEffect(() => {
    if (!user) return;
    setClassScope(user.role === 'teacher' ? user.classes : null);
    setActor(user.name);
  }, [user, setClassScope, setActor]);
  useEffect(() => {
    if (user?.role === 'teacher' && allowed.length > 0 && !allowed.includes(activeClassLabel)) switchClass(allowed[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, allowedKey, activeClassLabel]);
  // Headteachers land on the school overview.
  useEffect(() => {
    if (user?.role === 'headteacher') setHeadteacherOpen(true);
  }, [user?.id, user?.role]);

  const logout = useCallback(() => {
    store.discardStaged(false);
    setMenuOpen(false);
    setPanel(null);
    setHeadteacherOpen(false);
    setProfile(undefined);
    setManageTab(null);
    setStaffOpen(false);
    setActivityOpen(false);
    auth.logout();
  }, [store, auth]);

  if (!user) return <LoginScreen auth={auth} />;
  if (!isHead && allowed.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-canvas p-6 text-center">
        <p className="text-lg font-bold text-ink">No class is assigned to {user.name} yet.</p>
        <p className="text-sm text-slate-600">Ask the headteacher to assign your class in Staff &amp; PINs.</p>
        <button type="button" onClick={logout} className="btn-primary min-h-11">
          <LogOut size={18} aria-hidden />
          Switch user
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-canvas">
      <Header
        classLabel={store.workbook.classLabel}
        classLabels={store.visibleClasses.map((c) => c.label)}
        online={store.online}
        browserOnline={store.browserOnline}
        onlineSetting={store.settings.online}
        pendingSync={store.pendingSync}
        syncing={store.syncing}
        timeSavedSeconds={store.timeSavedSeconds}
        userName={user.name}
        onSwitchClass={store.switchClass}
        onToggleOnline={() => store.updateSettings({ online: !store.settings.online })}
        onOpenMenu={() => setMenuOpen(true)}
      />

      {/* Phone: one column. Laptop/projector: the live register sits beside it so cells visibly update. */}
      <main className="min-h-0 flex-1 lg:grid lg:grid-cols-[minmax(420px,520px)_1fr]">
        <section aria-label="Voice" className="scrollbar-thin h-full overflow-y-auto lg:border-r lg:border-slate-200">
          <VoiceHub
            store={store}
            onOpenManage={() => setManageTab('students')}
            onOpenProfile={(name) => setProfile(name)}
            readingRequest={readingRequest}
          />
        </section>
        <section aria-label="Live register" className="hidden h-full min-h-0 lg:block">
          <SheetViewer store={store} onRequestReset={requestReset} />
        </section>
      </main>

      {panel && (
        <div className="fixed inset-0 z-30 flex flex-col bg-canvas lg:hidden" role="dialog" aria-label={PANEL_TITLE[panel]}>
          <div className="flex shrink-0 items-center gap-2 bg-ink px-2 py-2 text-white">
            <button type="button" onClick={() => setPanel(null)} className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-white/15">
              <ArrowLeft size={20} aria-hidden />
              <span className="sr-only">Back</span>
            </button>
            <span className="text-base font-bold">{PANEL_TITLE[panel]}</span>
          </div>
          <div className="min-h-0 flex-1">
            <SheetViewer store={store} onRequestReset={requestReset} />
          </div>
        </div>
      )}

      <MenuDrawer
        open={menuOpen}
        queuedSms={queuedSms}
        onClose={closeMenu}
        onOpenPanel={openPanel}
        onManage={() => setManageTab('students')}
        onStudents={() => setProfile(null)}
        onHeadteacher={() => setHeadteacherOpen(true)}
        onStaff={() => setStaffOpen(true)}
        onActivity={() => setActivityOpen(true)}
        onLogout={logout}
        userName={user.name}
        isHeadteacher={isHead}
        onSettings={() => setSettingsOpen(true)}
        onUpload={(file) => void handleUpload(file)}
        onExport={store.exportXlsx}
        onLoadDemo={store.loadDemoClasses}
        onClear={requestReset}
      />

      <HeadteacherView store={store} open={headteacherOpen && isHead} onClose={() => setHeadteacherOpen(false)} />

      <StudentsModal
        store={store}
        open={profile !== undefined}
        name={profile ?? null}
        onClose={() => setProfile(undefined)}
        onReadingCheck={(student) => setReadingRequest({ student, level: 2, nonce: Date.now() })}
      />

      <SettingsModal open={settingsOpen} settings={store.settings} onSave={store.updateSettings} onClose={closeSettings} canEditKeys={isHead} />

      <ActivityLog
        open={activityOpen}
        onClose={() => setActivityOpen(false)}
        visibleClasses={store.visibleClasses.map((c) => c.label)}
        me={user.name}
        isHeadteacher={isHead}
      />

      <StaffModal
        auth={auth}
        open={staffOpen && isHead}
        classLabels={store.classList.map((c) => c.label)}
        onClose={() => setStaffOpen(false)}
        onSaved={(msg) => store.showToast(msg, 'ok')}
      />

      <ManageModal
        open={manageTab !== null}
        initialTab={manageTab ?? 'students'}
        store={store}
        classList={store.classList}
        activeClassLabel={store.activeClassLabel}
        onClose={closeManage}
        canManageClasses={isHead}
        onClassRenamed={(oldLabel, newLabel) => auth.renameClassForStaff(oldLabel, newLabel)}
        onClassDeleted={(label) => auth.renameClassForStaff(label, null)}
      />

      <ConfirmDialog
        open={pendingUpload !== null}
        title={`Open ${pendingUpload?.fileName ?? 'workbook'}?`}
        body={`This replaces the workbook on screen with ${pendingUpload?.sheets.length ?? 0} tab(s) from your file and clears the undo stack. Export the current workbook first if you still need it. Your file stays on this device.`}
        confirmLabel="Open workbook"
        tone="primary"
        onCancel={cancelUpload}
        onConfirm={() => {
          if (pendingUpload) store.loadUploadedWorkbook(pendingUpload);
          setPendingUpload(null);
        }}
      />
      <ConfirmDialog
        open={confirmReset}
        title="Clear register?"
        body="This clears all classes, students, SMS queue, undo stack and sync log on this device. It cannot be undone. Use 'Load demo classes' in the menu to start over with sample data."
        confirmLabel="Clear Register"
        tone="danger"
        onCancel={cancelReset}
        onConfirm={() => {
          store.resetDemo();
          setConfirmReset(false);
        }}
      />

      <ToastView toast={store.toast} onClose={() => store.setToast(null)} />
    </div>
  );
}
