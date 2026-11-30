cat << 'EOF' > index.js
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const pino = require('pino');

const { handleModerationCommand } = require('./moderation');
const { handleProtectionCommand, applyGroupProtection } = require('./protection');
const { handleSocialAndFunCommand, handleAutoRoastReply } = require('./social_fun');
const { state } = require('./state');

const OWNER_NUMBER = '201119815696';
const OWNER_JID = `${OWNER_NUMBER}@s.whatsapp.net`;

let isStarting = false;
let currentSock = null;
let pairingRequested = false;

function extractMessageText(msg) {
  const m = msg.message;
  if (!m) return '';
  if (m.ephemeralMessage?.message) {
    return extractMessageText({ message: m.ephemeralMessage.message });
  }
  if (m.viewOnceMessage?.message) {
    return extractMessageText({ message: m.viewOnceMessage.message });
  }
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

function parseCommand(bodyText) {
  if (!bodyText) return { command: '', argsText: '' };

  const multiWordCommands = [
    '.طرد الكل',
    '.منع لينكات',
    '.اسكت لينك',
    '.منع الفاظ',
    '.اسكت ألفاظ',
    '.منشن ادمن',
    '.اشتم شات',
    'حاله البوت'
  ];

  for (const cmd of multiWordCommands) {
    if (bodyText === cmd || bodyText.startsWith(cmd + ' ')) {
      return {
        command: cmd,
        argsText: bodyText.slice(cmd.length).trim()
      };
    }
  }

  const firstSpace = bodyText.indexOf(' ');
  if (firstSpace === -1) {
    return { command: bodyText, argsText: '' };
  }

  return {
    command: bodyText.slice(0, firstSpace).trim(),
    argsText: bodyText.slice(firstSpace + 1).trim()
  };
}

function isKnownCommand(command, rawText) {
  const allCommands = new Set([
    '.طرد',
    '.رفع',
    '.كتم',
    'فك',
    '.خرج',
    '.طرد الكل',
    '.بروفايل',
    '.منع لينكات',
    '.منع الفاظ',
    '.اسكت لينك',
    '.اسكت ألفاظ',
    '.عام',
    '.خاص',
    '.سماح',
    '.منع',
    'حاله البوت',
    '.بنج',
    '.تست',
    '.منشن',
    '.منشن ادمن',
    '.رابط',
    '.رقمه',
    '.متصلين',
    '.سجل',
    '.اشتم',
    'اشتم',
    '.اشتم شات',
    '.ايقاف',
    '.ترفيه',
    '.نكته',
    '.حظ',
    '.تحدي'
  ]);

  if (allCommands.has(command)) return true;

  if (command.startsWith('.')) {
    const noteName = command.slice(1);
    if (noteName && Object.prototype.hasOwnProperty.call(state.notes, noteName)) {
      return true;
    }
  }

  return rawText.trim().length > 0 && allCommands.has(rawText.trim());
}

async function startBot() {
  if (isStarting) return;
  isStarting = true;

  try {
    if (currentSock?.ws?.close) {
      try { currentSock.ws.close(); } catch {}
    }

    const { version } = await fetchLatestBaileysVersion();
    const { state: authState, saveCreds } = await useMultiFileAuthState('./auth_info');

    const sock = makeWASocket({
      version,
      logger: pino({ level: 'silent' }),
      auth: authState,
      printQRInTerminal: false,
      browser: ['Ubuntu', 'Chrome', '20.0.04']
    });

    currentSock = sock;

    if (!authState.creds.registered && !pairingRequested) {
      pairingRequested = true;
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(OWNER_NUMBER);
          const formatted = code?.match(/.{1,4}/g)?.join('-') || code;
          console.log(`\n🔑 كود الربط (${OWNER_NUMBER}): ${formatted}\n`);
        } catch (err) {
          pairingRequested = false;
          console.error('تعذر استخراج كود الربط:', err?.message || err);
        }
      }, 2500);
    }

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect } = update;

      if (connection === 'open') {
        isStarting = false;
        pairingRequested = false;
        console.log('Bot connected successfully.');
      } else if (connection === 'close') {
        isStarting = false;
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const reasonText = DisconnectReason[statusCode] || statusCode || 'unknown';
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

        console.log(`Connection closed (${reasonText}). Reconnecting: ${shouldReconnect}`);

        if (shouldReconnect) {
          setTimeout(() => {
            startBot();
          }, 3000);
        } else {
          console.log('Logged out. Delete auth_info and re-pair.');
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;

      for (const msg of messages) {
        if (!msg.message || msg.key.remoteJid === 'status@broadcast') continue;

        const chatJid = msg.key.remoteJid;
        const bodyText = extractMessageText(msg);

        try {
          const parsedEarly = bodyText ? parseCommand(bodyText) : { command: '', argsText: '' };
          const isCmdEarly = bodyText ? isKnownCommand(parsedEarly.command, bodyText) : false;

          if (!isCmdEarly && !msg.key.fromMe) {
            const roastSent = await handleAutoRoastReply({ sock, msg, chatJid });
            if (roastSent) continue;
          }

          if (!bodyText) continue;

          const protectedHandled = await applyGroupProtection({ sock, msg, chatJid, bodyText });
          if (protectedHandled) continue;

          const { command, argsText } = parsedEarly;
          if (!isCmdEarly) continue;

          const ctx = {
            sock,
            msg,
            chatJid,
            command,
            rawText: bodyText,
            argsText,
            ownerJid: OWNER_JID
          };

          const handledMod = await handleModerationCommand(ctx);
          if (handledMod) continue;

          const handledProt = await handleProtectionCommand(ctx);
          if (handledProt) continue;

          await handleSocialAndFunCommand(ctx);
        } catch (err) {
          console.error('Error handling message:', err?.message || err);
        }
      }
    });
  } catch (err) {
    isStarting = false;
    console.error('Start error:', err?.message || err);
    setTimeout(() => startBot(), 4000);
  }
}

startBot();
EOF
  
