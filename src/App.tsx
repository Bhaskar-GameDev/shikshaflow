import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from './components/ConfirmDialog';
import { Header } from './components/Header';
import { ManageModal } from './components/ManageModal';
import { MobileTabBar, type MobileTab } from './components/MobileTabBar';
import { SettingsModal } from './components/SettingsModal';
import { SheetViewer } from './components/SheetViewer';
import { SmsExportsPanel } from './components/SmsExportsPanel';
import { ToastView } from './components/Toast';
import { VoiceHub } from './components/VoiceHub';
import { useShikshaStore } from './store/useShikshaStore';
import type { Workbook } from './types';

export default function App() {
  const store = useShikshaStore();
  const [mobileTab, setMobileTab] = useState<MobileTab>('voice');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [pendingUpload, setPendingUpload] = useState<Workbook | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  // On phones, jump to the Live Sheet after a commit or undo so the pulsing cells are seen.
  const pulse = store.highlight?.nonce;
  useEffect(() => {
    if (pulse) setMobileTab('sheet');
  }, [pulse]);

  const { readWorkbookFile } = store;
  const handleUpload = useCallback(
    async (file: File) => {
      const workbook = await readWorkbookFile(file);
      if (workbook) setPendingUpload(workbook);
    },
    [readWorkbookFile],
  );

  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const closeManage = useCallback(() => setManageOpen(false), []);
  const cancelUpload = useCallback(() => setPendingUpload(null), []);
  const cancelReset = useCallback(() => setConfirmReset(false), []);
  const requestReset = useCallback(() => setConfirmReset(true), []);

  return (
    <div className="flex h-full flex-col">
      <Header
        classLabel={store.workbook.classLabel}
        online={store.online}
        browserOnline={store.browserOnline}
        onlineSetting={store.settings.online}
        pendingSync={store.pendingSync}
        syncing={store.syncing}
        usingGroq={store.settings.groqKey.trim() !== ''}
        onToggleOnline={() => store.updateSettings({ online: !store.settings.online })}
        onUpload={(file) => void handleUpload(file)}
        onExport={store.exportXlsx}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenManage={() => setManageOpen(true)}
      />

      <main className="min-h-0 flex-1 lg:grid lg:grid-cols-[42%_58%]">
        <section
          aria-label="Voice Hub"
          className={`${mobileTab === 'voice' ? 'block' : 'hidden'} scrollbar-thin h-full overflow-y-auto lg:block lg:border-r lg:border-slate-200`}
        >
          <VoiceHub store={store} onOpenManage={() => setManageOpen(true)} />
        </section>
        <section aria-label="Live Sheet" className={`${mobileTab === 'sheet' ? 'block' : 'hidden'} h-full min-h-0 lg:block`}>
          <SheetViewer store={store} onRequestReset={requestReset} />
        </section>
        <section
          aria-label="SMS and Exports"
          className={`${mobileTab === 'sms' ? 'block' : 'hidden'} scrollbar-thin h-full overflow-y-auto lg:hidden`}
        >
          <SmsExportsPanel store={store} onRequestReset={requestReset} />
        </section>
      </main>

      <MobileTabBar
        active={mobileTab}
        onChange={setMobileTab}
        pendingDiff={store.staged !== null}
        queuedSms={store.smsQueue.filter((m) => m.status === 'Queued').length}
      />

      <SettingsModal open={settingsOpen} settings={store.settings} onSave={store.updateSettings} onClose={closeSettings} />

      <ManageModal
        open={manageOpen}
        store={store}
        classList={store.classList}
        activeClassLabel={store.activeClassLabel}
        onClose={closeManage}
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
        body="This clears all data, students, SMS queue, undo stack and sync log on this device. It cannot be undone. You will be taken back to the setup wizard."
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
