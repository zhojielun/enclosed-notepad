import type { Credentials } from './pads.crypto';
import { createSignal } from 'solid-js';
import { fetchAdminStatus, fetchAllVersions, fetchVersionContentAsAdmin } from '../admin/admin.services';
import { adminStore } from '../admin/admin.store';
import { authStore } from '../auth/auth.store';
import { getPublicSettings } from '../settings/public-settings';
import { isHttpErrorWithCode, isHttpErrorWithStatusCode, isUnreachableError } from '../shared/http/http-errors';
import { deleteLocalCopy, getLocalCopy, type LocalCopy, saveLocalCopy } from './local-copies';
import { decryptPad, deriveCredentials, deriveCredentialsFromMasterKey, deriveReadKey, encryptPad, encryptPadPreview, fromBase64Url, sealCredentials, toBase64Url } from './pads.crypto';
import { createReadLink, deletePad, deleteReadLink, fetchPad, fetchVersionContent, fetchVersions, savePad } from './pads.services';
import { forgetKey, getRememberedKey, rememberKey } from './remembered-keys';

export { createPadSession };

const RETRY_DELAY_MS = 2000;
const LOCAL_COPY_DELAY_MS = 300;
const MAX_UNCONFIRMED_SAVES = 20;
const AUTO_LOCK_CHECK_INTERVAL_MS = 5000;
const DAY_IN_SECONDS = 24 * 60 * 60;

type View = 'loading' | 'locked' | 'editor' | 'unreachable' | 'forbidden';
type Status = 'new' | 'typing' | 'saving' | 'saved' | 'synced' | 'retrying' | 'offline' | 'unsaved' | 'deleted';
type Notice = 'conflict' | 'locked-elsewhere' | 'login-required' | 'too-large' | 'banned' | 'admin-only' | 'password-required' | 'deleted-elsewhere';
// Either a time without changes, a date, or none for a permanent pad
type Expiration = { ttlInSeconds: number | null; expirationDate: string | null };
type RemotePad = { credentials: Credentials | null; version: number; expiration: Expiration; readId: string | null; text?: string };
// The salt and the sealed key are only given to the admin, whom the versions of the previous passwords are shown too
export type Version = { version: number; updatedAt: string; size: number; salt?: string | null; sealedKey?: string | null };

// Loads, saves and synchronizes one pad
function createPadSession({ name }: { name: string }) {
  const [getView, setView] = createSignal<View>('loading');
  const [getStatus, setStatus] = createSignal<Status>('new');
  const [getNotice, setNotice] = createSignal<Notice | null>(null);
  const [getText, setText] = createSignal('');
  const [getCredentials, setCredentials] = createSignal<Credentials | null>(null);
  const [getExpiration, setExpiration] = createSignal<Expiration>({ ttlInSeconds: null, expirationDate: null });
  // 0 when the pad is not on the server
  const [getVersion, setVersion] = createSignal(0);
  const [getReadId, setReadId] = createSignal<string | null>(null);

  let salt = '';
  let savedText: string | null = '';
  // The saves without answer: the server may have received any of them
  let unconfirmedSaves: { text: string; credentials: Credentials | null }[] = [];
  let conflictingPad: RemotePad | null = null;
  // No saving nor syncing until the user answers the notice
  let isPaused = false;
  let isWaitingForInput = false;
  let isDisposed = false;
  let isPasswordRequired = getPublicSettings().isPasswordRequired;
  let lastActivityAt = Date.now();
  let autoLockTimer: ReturnType<typeof setInterval> | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  // For the content replaced by the next save to be kept in the history
  let shouldKeepPrevious = false;

  const writerId = Math.random().toString(36);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  let copyQueue: Promise<unknown> = Promise.resolve();
  let localCopy: LocalCopy | null = null;
  // Set when the pad has to be opened without the server
  let offlineCopy: LocalCopy | null = null;
  let isRemoved = false;
  // The changes left by a previous page are now handled by this one
  let shouldReplaceDraft = false;

  // Existing open pads stay editable
  const getIsPasswordMissing = () => isPasswordRequired && getVersion() === 0 && !getCredentials();

  const isDirty = () => !isWaitingForInput && getText() !== savedText;

  // The server operations run one at a time, in order
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  function pause(notice: Notice) {
    isPaused = true;
    setNotice(notice);
    setStatus('unsaved');
  }

  // ---------- Local copy ----------

  async function writeLocalCopy() {
    const text = getText();
    const version = getVersion();
    const credentials = getCredentials();

    // A text waiting for its password must not be stored unencrypted
    if (getView() !== 'editor' || isRemoved || isWaitingForInput || getIsPasswordMissing() || (version === 0 && text === '')) {
      return { isStored: false };
    }

    const copy = { name, salt: credentials?.salt ?? null, version, expiration: getExpiration(), isDirty: isDirty(), writerId, savedAt: Date.now() };

    const content = credentials ? await encryptPad({ text, key: credentials.key, name }) : text;
    const result = await saveLocalCopy({ copy: { ...copy, content }, shouldReplaceDraft });
    shouldReplaceDraft = false;

    return result;
  }

  // One at a time, for an older text not to replace a newer one
  function storeLocally() {
    clearTimeout(copyTimer);
    const result = copyQueue.then(writeLocalCopy).catch(() => ({ isStored: false }));
    copyQueue = result;

    return result;
  }

  function scheduleLocalCopy() {
    clearTimeout(copyTimer);
    copyTimer = setTimeout(storeLocally, LOCAL_COPY_DELAY_MS);
  }

  async function removeLocalCopy() {
    clearTimeout(copyTimer);
    copyQueue = copyQueue.then(async () => deleteLocalCopy({ name }));
    await copyQueue;
  }

  // Null when it was encrypted with another password. An encrypted copy must never end up in an open pad.
  async function readLocalCopy({ copy, credentials }: { copy: LocalCopy; credentials: Credentials | null }) {
    if (copy.salt === null) {
      return copy.content;
    }

    return credentials?.salt === copy.salt ? decryptPad({ encrypted: copy.content, key: credentials.key, name }).catch(() => null) : null;
  }

  // ---------- Remembered key ----------

  const getIsRemembered = () => getRememberedKey({ name }) !== null;
  const forget = () => forgetKey({ name });
  const remember = ({ masterKey }: Credentials) => rememberKey({ name, key: toBase64Url(masterKey) });

  // ---------- Reading ----------

  // Returns null when there is no pad, and throws a 401 when the credentials do not open it
  async function fetchRemotePad({ credentials, since }: { credentials: Credentials | null; since?: number }) {
    const { pad } = await fetchPad({ name, token: credentials?.token, since });

    return readPad({ pad, credentials });
  }

  async function readPad({ pad, credentials }: { pad: Awaited<ReturnType<typeof fetchPad>>['pad']; credentials: Credentials | null }): Promise<RemotePad | null> {
    if (!pad) {
      return null;
    }

    const { isEncrypted, content, version, ttlInSeconds = null, expirationDate = null, readId = null } = pad;

    if (version === undefined || (isEncrypted && !credentials)) {
      throw Object.assign(new Error('Password required'), { status: 401 });
    }

    const text = content !== undefined && isEncrypted ? await decryptPad({ encrypted: content, key: credentials!.key, name }) : content;

    return { credentials: isEncrypted ? credentials : null, version, expiration: { ttlInSeconds, expirationDate }, readId, text };
  }

  function applyRemotePad({ credentials, version, expiration, readId, text }: RemotePad) {
    setCredentials(credentials);
    setVersion(version);
    setExpiration(expiration);
    setReadId(readId);

    if (text !== undefined) {
      savedText = text;
      setText(text);
    }

    scheduleLocalCopy();
  }

  function openEditor(pad: RemotePad | null) {
    if (pad) {
      applyRemotePad(pad);
      setStatus('saved');
    } else {
      const { defaultTtlDays } = getPublicSettings();
      setExpiration({ ttlInSeconds: defaultTtlDays && defaultTtlDays * DAY_IN_SECONDS, expirationDate: null });
      announceRestrictions();
    }

    showEditor();
  }

  function showEditor() {
    setView('editor');
    clearInterval(pollTimer);
    clearInterval(autoLockTimer);
    lastActivityAt = Date.now();

    if (!isDisposed) {
      pollTimer = setInterval(poll, getPublicSettings().pollIntervalSeconds * 1000);
      autoLockTimer = setInterval(lockWhenIdle, AUTO_LOCK_CHECK_INTERVAL_MS);
    }
  }

  // Better know it before writing. The server enforces them anyway.
  async function announceRestrictions() {
    if (getIsPasswordMissing()) {
      setNotice('password-required');
    }

    const { creationAccess } = getPublicSettings();
    const isRestricted = creationAccess === 'admin' || (creationAccess === 'users' && !authStore.getIsAuthenticated());

    if (isRestricted && !await adminStore.getToken() && getVersion() === 0) {
      pause(creationAccess === 'admin' ? 'admin-only' : 'login-required');
    }
  }

  // Opens the pad of the server, with the changes this device could not send
  async function openPad(pad: RemotePad | null) {
    const copy = localCopy;
    localCopy = null;
    const draft = copy?.isDirty ? await readLocalCopy({ copy, credentials: pad?.credentials ?? null }) : null;

    shouldReplaceDraft = draft !== null;
    openEditor(pad);

    if (!copy || draft === null || draft === pad?.text) {
      if (!pad && !copy?.isDirty) {
        await removeLocalCopy();
      }

      return;
    }

    setText(draft);

    if (!pad && copy.version !== 0) {
      isWaitingForInput = true;
      setNotice('deleted-elsewhere');
      setStatus('deleted');
      return;
    }

    if (pad && copy.version !== pad.version) {
      // Until the user chooses, the text stays based on the version it was written from
      setVersion(copy.version);
      conflictingPad = pad;
      pause('conflict');
      return;
    }

    if (!pad) {
      setExpiration(copy.expiration);
    }

    if (!isPaused) {
      setStatus('typing');
      scheduleSave(0);
    }
  }

  // Throws a 401, as the server would, when the credentials do not open it
  async function openOfflineCopy({ copy, credentials }: { copy: LocalCopy; credentials: Credentials | null }) {
    const text = await readLocalCopy({ copy, credentials });

    if (text === null) {
      throw Object.assign(new Error('Password required'), { status: 401 });
    }

    offlineCopy = null;
    shouldReplaceDraft = true;
    setCredentials(credentials);
    setVersion(copy.version);
    setExpiration(copy.expiration);
    setText(text);
    savedText = copy.isDirty ? null : text;
    setStatus('offline');
    showEditor();

    if (copy.isDirty) {
      // The previous page may have sent it just before closing
      unconfirmedSaves = [{ text, credentials }];
      scheduleSave(RETRY_DELAY_MS);
    }
  }

  async function loadOffline(copy: LocalCopy) {
    if (copy.salt === null) {
      await openOfflineCopy({ copy, credentials: null });
      return;
    }

    offlineCopy = copy;
    salt = copy.salt;
    const rememberedKey = getRememberedKey({ name });

    if (rememberedKey) {
      try {
        await openOfflineCopy({ copy, credentials: await deriveCredentialsFromMasterKey({ masterKey: fromBase64Url(rememberedKey), salt }) });
        return;
      } catch {}
    }

    setView('locked');
  }

  async function openWithMasterKey({ masterKey, password }: { masterKey: Uint8Array<ArrayBuffer>; password?: string }) {
    await openPad(await fetchRemotePad({ credentials: await deriveCredentialsFromMasterKey({ masterKey, salt, password }) }));
  }

  async function load({ isNew = false }: { isNew?: boolean } = {}) {
    // Nothing to wait for. If the name is already taken after all, the first save reports a conflict.
    if (isNew) {
      openEditor(null);
      return;
    }

    setView('loading');
    offlineCopy = null;
    const copyLoading = getLocalCopy({ name });

    try {
      const { pad } = await fetchPad({ name });
      localCopy = await copyLoading;

      if (!pad?.isEncrypted) {
        await openPad(await readPad({ pad, credentials: null }));
        return;
      }

      salt = pad.salt!;
    } catch (error) {
      const copy = isUnreachableError({ error }) ? await copyLoading : null;

      if (copy) {
        await loadOffline(copy);
        return;
      }

      setView(isHttpErrorWithCode({ error, code: 'ip.banned' }) ? 'forbidden' : 'unreachable');
      return;
    }

    try {
      const secrets = await adminStore.getPadSecrets({ name });
      const rememberedKey = getRememberedKey({ name });

      if (secrets) {
        await openWithMasterKey(secrets);
        return;
      }

      if (rememberedKey) {
        await openWithMasterKey({ masterKey: fromBase64Url(rememberedKey) });
        return;
      }
    } catch (error) {
      if (isHttpErrorWithStatusCode({ error, statusCode: 401 })) {
        forget();
      }
    }

    setView('locked');
  }

  async function unlock({ password, shouldRemember }: { password: string; shouldRemember: boolean }) {
    const credentials = await deriveCredentials({ password, salt });

    if (offlineCopy) {
      await openOfflineCopy({ copy: offlineCopy, credentials });

      if (shouldRemember) {
        remember(credentials);
      }

      return;
    }

    const pad = await fetchRemotePad({ credentials });

    if (shouldRemember) {
      remember(credentials);
    }

    await openPad(pad);
  }

  // ---------- Saving ----------

  async function put({ credentials = getCredentials(), expiration = getExpiration() }: { credentials?: Credentials | null; expiration?: Expiration } = {}) {
    const text = getText();
    const version = getVersion();
    const currentCredentials = getCredentials();
    const canKeepEncryption = version !== 0 && credentials === currentCredentials;

    const buildEncryption = async () => {
      if (!credentials) {
        return null;
      }

      if (canKeepEncryption) {
        return 'unchanged' as const;
      }

      const adminStatus = await fetchAdminStatus();

      if (!adminStatus.isConfigured) {
        throw Object.assign(new Error('Admin not configured'), { status: 409, body: { error: { code: 'admin.not_configured' } } });
      }

      return {
        salt: credentials.salt,
        token: credentials.token,
        sealedKey: await sealCredentials({ credentials, publicKey: adminStatus.publicKey, name }),
      };
    };

    const encryption = await buildEncryption();
    const content = credentials ? await encryptPad({ text, key: credentials.key, name }) : text;

    const encryptedPreview = credentials ? await encryptPadPreview({ text, key: credentials.key, name, length: getPublicSettings().previewLength }) : null;

    const isAlreadyListed = unconfirmedSaves.some(save => save.text === text && save.credentials === credentials);

    if (!isAlreadyListed) {
      unconfirmedSaves = [...unconfirmedSaves, { text, credentials }].slice(-MAX_UNCONFIRMED_SAVES);
    }

    const { version: newVersion } = await savePad({
      name,
      token: currentCredentials?.token,
      body: { content, encryption, encryptedPreview, ...expiration, baseVersion: version, ...(shouldKeepPrevious ? { shouldKeepPrevious } : {}) },
    });

    unconfirmedSaves = [];
    shouldKeepPrevious = false;
    savedText = text;
    setVersion(newVersion);
    setExpiration(expiration);
    setCredentials(credentials);

    // The server removes the link when the password changes
    if (!canKeepEncryption && (credentials || currentCredentials)) {
      setReadId(null);
    }

    // At once, for the text not to be taken for an unsent one if the page is closed now
    storeLocally();
  }

  function scheduleSave(delay = getPublicSettings().saveDelayMs) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => enqueue(save), delay);
  }

  async function save() {
    if (isPaused || !isDirty()) {
      return;
    }

    // The text must not reach the server unencrypted: it gets saved when setting the password
    if (getIsPasswordMissing()) {
      setNotice('password-required');
      setStatus('unsaved');
      return;
    }

    // Without network, better a steady status than one changing at each attempt
    if (getStatus() !== 'offline') {
      setStatus('saving');
    }

    let retryDelay = getPublicSettings().saveDelayMs;

    try {
      await put();
      setStatus(isDirty() ? 'typing' : 'saved');
    } catch (error) {
      retryDelay = await handleSaveError(error);
    }

    if (isDirty() && !isPaused) {
      scheduleSave(retryDelay);
    }
  }

  // Returns the delay before trying again
  async function handleSaveError(error: unknown): Promise<number> {
    if (isHttpErrorWithCode({ error, code: 'pad.conflict' }) || isHttpErrorWithCode({ error, code: 'pad.wrong_password' })) {
      try {
        await reconcile();
        return 0;
      } catch {
        setStatus('retrying');
        return RETRY_DELAY_MS;
      }
    }

    if (isHttpErrorWithCode({ error, code: 'pad.not_found' })) {
      // Deleted or expired while typing: create it again
      setVersion(0);
      return 0;
    }

    if (isHttpErrorWithCode({ error, code: 'pad.invalid_expiration' })) {
      // The chosen date passed while typing: better keep the text than lose it
      setExpiration({ ttlInSeconds: null, expirationDate: null });
      return 0;
    }

    if (isHttpErrorWithCode({ error, code: 'auth.unauthorized' })) {
      pause('login-required');
      return 0;
    }

    if (isHttpErrorWithCode({ error, code: 'creation.restricted' })) {
      pause('admin-only');
      return 0;
    }

    if (isHttpErrorWithCode({ error, code: 'pad.password_required' })) {
      // Required since the page was opened
      isPasswordRequired = true;
      return 0;
    }

    if (isHttpErrorWithCode({ error, code: 'ip.banned' })) {
      pause('banned');
      return 0;
    }

    if (isHttpErrorWithStatusCode({ error, statusCode: 413 })) {
      pause('too-large');
      return 0;
    }

    const { isStored } = isUnreachableError({ error }) ? await storeLocally() : { isStored: false };
    setStatus(isStored ? 'offline' : 'retrying');
    return RETRY_DELAY_MS;
  }

  // The server has something else than what we expected: either someone else changed the pad,
  // or a previous save went through but its response got lost.
  async function reconcile() {
    // The latest ones first
    const attempts = new Set([...unconfirmedSaves.map(({ credentials }) => credentials).reverse(), getCredentials()]);
    let pad: RemotePad | null | undefined;

    for (const credentials of attempts) {
      try {
        pad = await fetchRemotePad({ credentials });
        break;
      } catch (error) {
        if (!isHttpErrorWithStatusCode({ error, statusCode: 401 })) {
          throw error;
        }
      }
    }

    if (pad === undefined) {
      pause('locked-elsewhere');
      return;
    }

    if (pad === null) {
      setVersion(0);
      return;
    }

    if (pad.text === getText() || unconfirmedSaves.some(({ text }) => text === pad.text)) {
      const { text, ...rest } = pad;
      applyRemotePad(rest);
      savedText = text ?? null;
      unconfirmedSaves = [];
      shouldKeepPrevious = false;
      storeLocally();
      // What was written since then is about to be saved
      setStatus(isDirty() ? 'typing' : 'saved');
      return;
    }

    conflictingPad = pad;
    pause('conflict');
  }

  function resolveConflict({ keep }: { keep: 'mine' | 'theirs' }) {
    const pad = conflictingPad;
    conflictingPad = null;
    isPaused = false;
    setNotice(null);

    if (!pad) {
      return;
    }

    if (keep === 'theirs') {
      applyRemotePad(pad);
      setStatus('saved');
      return;
    }

    const { text, ...rest } = pad;
    applyRemotePad(rest);
    savedText = text ?? null;
    scheduleSave(0);
  }

  // Saves the pad with other settings. Throws when it did not work.
  async function change(changes: { credentials?: Credentials | null; expiration?: Expiration }) {
    await enqueue(async () => {
      if (isPaused) {
        throw new Error('The pad has a pending issue');
      }

      setStatus('saving');

      try {
        await put(changes);
        setStatus(isDirty() ? 'typing' : 'saved');

        if (getNotice() === 'password-required') {
          setNotice(null);
        }
      } catch (error) {
        setStatus(getVersion() === 0 ? 'new' : 'unsaved');

        if (!['admin.not_configured', 'pad.invalid_expiration'].some(code => isHttpErrorWithCode({ error, code }))) {
          await handleSaveError(error);
        }

        // The change may have been applied even though its response got lost
        if (changes.credentials === undefined || getCredentials() !== changes.credentials) {
          throw error;
        }
      }
    });
  }

  async function setPassword({ password }: { password: string }) {
    const wasRemembered = getIsRemembered();
    const credentials = await deriveCredentials({ password });
    await change({ credentials });

    if (wasRemembered) {
      remember(credentials);
    }
  }

  async function removePassword() {
    await change({ credentials: null });
    forget();
  }

  async function changeExpiration(expiration: Expiration) {
    if (getVersion() === 0) {
      setExpiration(expiration);
      return;
    }

    await change({ expiration });
  }

  async function remove() {
    clearTimeout(saveTimer);
    await enqueue(async () => {
      await deletePad({ name, token: getCredentials()?.token });
      isPaused = true;
      isRemoved = true;
      savedText = getText();
    });
    await removeLocalCopy();
    forget();
  }

  // ---------- History ----------

  // Null when nobody is logged in as admin
  const getAllVersions = async () => adminStore.withSession(async ({ token }) => fetchAllVersions({ token, name }));

  async function getVersions(): Promise<{ versions: Version[] }> {
    return await getAllVersions() ?? fetchVersions({ name, token: getCredentials()?.token });
  }

  async function getVersionText({ version, salt, sealedKey }: Version) {
    // Not from the admin list
    if (salt === undefined) {
      const credentials = getCredentials();
      const { content } = await fetchVersionContent({ name, token: credentials?.token, version });

      return credentials ? decryptPad({ encrypted: content, key: credentials.key, name }) : content;
    }

    const text = await adminStore.withSession(async ({ token }) => {
      const { content } = await fetchVersionContentAsAdmin({ token, name, version });

      return salt && sealedKey ? adminStore.decryptPadContent({ name, sealedKey, salt, content }) : content;
    });

    if (text === null) {
      throw new Error('Not logged in');
    }

    return text;
  }

  // An ordinary change, that can be undone from the history too. Throws when the current text is not saved yet.
  async function restoreText(text: string) {
    await enqueue(async () => {
      await save();

      if (isPaused || isDirty()) {
        throw new Error('The current text is not saved');
      }

      isWaitingForInput = false;
      setText(text);

      if (isDirty()) {
        shouldKeepPrevious = true;
        setStatus('typing');
        scheduleSave(0);
      }
    });
  }

  // ---------- Read-only link ----------

  async function getReadUrl() {
    const readId = getReadId();
    const credentials = getCredentials();

    if (!readId) {
      return null;
    }

    // What follows the # never reaches the server
    return `${window.location.origin}/r/${readId}${credentials ? `#${await deriveReadKey(credentials)}` : ''}`;
  }

  async function addReadLink() {
    await enqueue(async () => {
      const { readId } = await createReadLink({ name, token: getCredentials()?.token });
      setReadId(readId);
    });
  }

  async function removeReadLink() {
    await enqueue(async () => {
      await deleteReadLink({ name, token: getCredentials()?.token });
      setReadId(null);
    });
  }

  // ---------- Locking ----------

  // Pointless for the pads that open by themselves: the remembered ones, and all of them for the admin
  const getCanLock = () => getCredentials() !== null && !isPaused && !isDirty() && !getIsRemembered() && !adminStore.getSession();

  function lockWhenIdle() {
    const { autoLockMinutes } = getPublicSettings();
    const getIsIdle = () => autoLockMinutes !== null && Date.now() - lastActivityAt >= autoLockMinutes * 60_000;

    if (!getIsIdle() || !getCanLock()) {
      return;
    }

    enqueue(async () => {
      if (!getIsIdle() || !getCanLock()) {
        return;
      }

      clearInterval(pollTimer);
      clearInterval(autoLockTimer);
      salt = getCredentials()!.salt;
      setView('locked');
      setCredentials(null);
      setVersion(0);
      savedText = '';
      setText('');
    });
  }

  // ---------- Syncing ----------

  function poll() {
    const shouldSkip = () => document.hidden || isPaused || isDirty() || getVersion() === 0 || isDisposed;

    if (shouldSkip()) {
      return;
    }

    enqueue(async () => {
      if (shouldSkip()) {
        return;
      }

      try {
        const pad = await fetchRemotePad({ credentials: getCredentials(), since: getVersion() });

        if (!pad) {
          isWaitingForInput = true;
          setVersion(0);
          setNotice('deleted-elsewhere');
          setStatus('deleted');
          return;
        }

        // The network is back
        if (getStatus() === 'offline' && !isDirty()) {
          setStatus('saved');
        }

        // When the user typed during the request, their save will detect the conflict
        if (pad.version !== getVersion() && !isDirty()) {
          applyRemotePad(pad);
          setStatus('synced');
        } else if (pad.version === getVersion()) {
          setReadId(pad.readId);
        }
      } catch (error) {
        if (isHttpErrorWithStatusCode({ error, statusCode: 401 })) {
          pause('locked-elsewhere');
        }
      }
    });
  }

  function onOnline() {
    if (isDirty()) {
      scheduleSave(0);
    } else {
      poll();
    }
  }

  window.addEventListener('online', onOnline);

  return {
    getView,
    getStatus,
    getNotice,
    getText,
    getExpiration,
    getIsEncrypted: () => getCredentials() !== null,
    getIsOnServer: () => getVersion() !== 0,
    getIsRemembered,
    isDirty,

    load,
    unlock,
    setPassword,
    removePassword,
    changeExpiration,
    remove,
    resolveConflict,
    getReadId,
    getReadUrl,
    addReadLink,
    removeReadLink,
    getVersions,
    getVersionText,
    restoreText,
    storeLocally,

    // Once logged in, saves what was written before
    resumeAfterLogin() {
      isPaused = false;
      setNotice(getIsPasswordMissing() ? 'password-required' : null);
      setStatus(getVersion() === 0 ? 'new' : 'saved');

      if (isDirty()) {
        setStatus('typing');
        scheduleSave(0);
      }
    },

    input(text: string) {
      if (isWaitingForInput) {
        isWaitingForInput = false;
        savedText = null;
        setNotice(null);
      }

      setText(text);
      scheduleLocalCopy();

      if (getNotice() === 'too-large') {
        isPaused = false;
        setNotice(null);
      }

      if (!isPaused && isDirty()) {
        // Without network the text is only on this device: do not suggest otherwise
        if (getStatus() !== 'offline') {
          setStatus('typing');
        }

        scheduleSave();
      }
    },

    forget,

    noteActivity() {
      lastActivityAt = Date.now();
    },

    dispose() {
      isDisposed = true;
      window.removeEventListener('online', onOnline);
      clearTimeout(copyTimer);

      if (isDirty()) {
        storeLocally();
      }

      clearInterval(pollTimer);
      clearInterval(autoLockTimer);

      if (isDirty()) {
        scheduleSave(0);
      }
    },
  };
}
