import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { loadConfig } from "../config/index.js";
import { createLogger } from "../lib/logger.js";
import { validateIndianWhatsAppPhone } from "../lib/phoneUtils.js";
import { sendWhatsAppMessage } from "./whatsappClient.js";

const log = createLogger("pendingNotifications");

export type PendingNotification = {
  phone: string;
  referenceId: string;
  message: string;
  attempts: number;
  lastAttemptAt: string;
};

type PendingStore = {
  items: PendingNotification[];
};

function getPendingFilePath(): string {
  return (
    process.env.PENDING_WHATSAPP_FILE?.trim() ||
    loadConfig().pendingNotificationsFile
  );
}

function getMaxAttempts(): number {
  return loadConfig().pendingNotificationsMaxAttempts;
}

async function loadStore(): Promise<PendingStore> {
  const filePath = getPendingFilePath();
  try {
    const raw = await readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as PendingStore;
    if (!Array.isArray(parsed.items)) return { items: [] };
    return parsed;
  } catch {
    return { items: [] };
  }
}

async function saveStore(store: PendingStore): Promise<void> {
  const filePath = getPendingFilePath();
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
}

function pendingKey(phone: string, referenceId: string): string {
  return `${phone}|${referenceId}`;
}

/** Queues a failed delivery for retry on the next sync run. */
export async function enqueueFailedDelivery(
  phone: string,
  referenceId: string,
  message: string
): Promise<void> {
  const validation = validateIndianWhatsAppPhone(phone);
  if (!validation.ok) {
    log.unsent(
      `not queued — ${validation.reason} (GR ${referenceId})`
    );
    return;
  }

  const store = await loadStore();
  const key = pendingKey(validation.digits, referenceId);
  const existing = store.items.find(
    (item) => pendingKey(item.phone, item.referenceId) === key
  );

  if (existing) {
    existing.message = message;
    existing.attempts += 1;
    existing.lastAttemptAt = new Date().toISOString();
  } else {
    store.items.push({
      phone: validation.digits,
      referenceId,
      message,
      attempts: 1,
      lastAttemptAt: new Date().toISOString(),
    });
  }

  await saveStore(store);
  log.info(
    `Queued retry for ${validation.digits} (GR ${referenceId}, attempt ${existing?.attempts ?? 1})`
  );
}

/** Removes a successfully delivered item from the queue. */
export async function removePendingDelivery(
  phone: string,
  referenceId: string
): Promise<void> {
  const validation = validateIndianWhatsAppPhone(phone);
  if (!validation.ok) return;

  const store = await loadStore();
  const key = pendingKey(validation.digits, referenceId);
  const before = store.items.length;
  store.items = store.items.filter(
    (item) => pendingKey(item.phone, item.referenceId) !== key
  );
  if (store.items.length < before) {
    await saveStore(store);
  }
}

/**
 * Retries queued notifications from prior failed sends.
 * Called at the start of each Supabase sync.
 */
export async function retryPendingDeliveries(): Promise<{
  retried: number;
  sent: number;
  dropped: number;
  remaining: number;
}> {
  const store = await loadStore();
  if (!store.items.length) {
    return { retried: 0, sent: 0, dropped: 0, remaining: 0 };
  }

  log.info(`Retrying ${store.items.length} pending notification(s)`);

  const maxAttempts = getMaxAttempts();
  const kept: PendingNotification[] = [];
  let sent = 0;
  let dropped = 0;

  for (const item of store.items) {
    if (item.attempts >= maxAttempts) {
      log.unsent(
        `dropped after ${item.attempts} attempts: ${item.phone} (GR ${item.referenceId})`
      );
      dropped += 1;
      continue;
    }

    const ok = await sendWhatsAppMessage(
      item.phone,
      item.message,
      item.referenceId
    );
    if (ok) {
      sent += 1;
      continue;
    }

    item.attempts += 1;
    item.lastAttemptAt = new Date().toISOString();
    kept.push(item);
  }

  await saveStore({ items: kept });

  if (sent > 0 || dropped > 0) {
    log.info(
      `Pending retry done: ${sent} sent, ${dropped} dropped, ${kept.length} still queued`
    );
  }

  return {
    retried: store.items.length,
    sent,
    dropped,
    remaining: kept.length,
  };
}
