cat << 'EOF' > protection.js
const fs = require('fs');
const path = require('path');
const { getGroupConfig, saveData, reactSuccess, reactFail } = require('./state');
const { cleanDigits } = require('./moderation');

const BAD_WORDS_FILE = path.join(__dirname, 'bad_words.json');
const DEFAULT_BAD_WORDS = [
  'احبه', 'عرص', 'خول', 'شرموط', 'لبوه', 'متناك', 'منيوك', 'فاجره', 'كسم', 'طيز'
];

function loadBadWords() {
  try {
    if (!fs.existsSync(BAD_WORDS_FILE)) {
      fs.writeFileSync(BAD_WORDS_FILE, JSON.stringify(DEFAULT_BAD_WORDS, null, 2), 'utf8');
      return [...DEFAULT_BAD_WORDS];
    }
    const list = JSON.parse(fs.readFileSync(BAD_WORDS_FILE, 'utf8'));
    return Array.isArray(list) ? list.map((w) => String(w).toLowerCase()) : [...DEFAULT_BAD_WORDS];
  } catch {
    return [...DEFAULT_BAD_WORDS];
  }
}

let badWords = loadBadWords();

function reloadBadWords() {
  badWords = loadBadWords();
  return badWords;
}

function containsLink(text) {
  if (!text) return false;
  return /(https?:\/\/|www\.|chat\.whatsapp\.com\/|t\.me\/|instagram\.com\/|facebook\.com\/|tiktok\.com\/|youtube\.com\/)/i.test(text);
}

function containsBadWord(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return badWords.some((word) => word && lower.includes(word));
}

function isBotMentioned(msg, sock) {
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  const mentioned = Array.isArray(ctx?.mentionedJid) ? ctx.mentionedJid : [];
  const botId = cleanDigits(sock.user?.id);
  const botLid = cleanDigits(sock.user?.lid);

  return mentioned.some((jid) => {
    const num = cleanDigits(jid);
    return (botId && num === botId) || (botLid && num === botLid);
  });
}

function isAdminMember(metadata, jidOrNum) {
  const num = cleanDigits(jidOrNum);
  const found = metadata.participants.find((p) => {
    const pNum = cleanDigits(p.id);
    const pLid = cleanDigits(p.lid);
    return (num && pNum === num) || (num && pLid === num);
  });
  return Boolean(found && (found.admin === 'admin' || found.admin === 'superadmin'));
}

async function handleProtectionCommand({ sock, msg, chatJid, command, ownerJid }) {
  if (!chatJid.endsWith('@g.us')) {
    await reactFail(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'أوامر الحماية خاصة بالجروبات فقط.' }, { quoted: msg });
    return true;
  }

  const metadata = await sock.groupMetadata(chatJid);
  const sender = msg.key.participant || msg.key.remoteJid;
  const senderNum = cleanDigits(sender);
  const isOwner = (senderNum && senderNum === cleanDigits(ownerJid)) || msg.key.fromMe;
  const isAdmin = isOwner || isAdminMember(metadata, sender);

  if (!isAdmin) {
    await reactFail(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'الأمر ده للمشرفين فقط.' }, { quoted: msg });
    return true;
  }

  const groupCfg = getGroupConfig(chatJid);

  if (command === '.منع لينكات') {
    groupCfg.antiLink = true;
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'تم تفعيل منع اللينكات (5 إنذارات).' }, { quoted: msg });
    return true;
  }

  if (command === '.اسكت لينك') {
    groupCfg.antiLink = false;
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'تم إيقاف منع اللينكات والإنذارات الخاصة بها.' }, { quoted: msg });
    return true;
  }

  if (command === '.منع الفاظ') {
    groupCfg.antiBadWords = true;
    reloadBadWords();
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'تم تفعيل منع الألفاظ (5 إنذارات).' }, { quoted: msg });
    return true;
  }

  if (command === '.اسكت ألفاظ') {
    groupCfg.antiBadWords = false;
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'تم إيقاف منع الألفاظ والإنذارات الخاصة بها.' }, { quoted: msg });
    return true;
  }

  return false;
}

async function applyGroupProtection({ sock, msg, chatJid, bodyText }) {
  if (!chatJid.endsWith('@g.us') || msg.key.fromMe) return false;

  const groupCfg = getGroupConfig(chatJid);
  const sender = msg.key.participant;
  if (!sender) return false;

  const senderNum = cleanDigits(sender);
  const isMuted = groupCfg.muted.some((m) => cleanDigits(m) === senderNum);
  if (isMuted) {
    await sock.sendMessage(chatJid, { delete: msg.key }).catch(() => {});
    return true;
  }

  const metadata = await sock.groupMetadata(chatJid).catch(() => null);
  if (!metadata) return false;

  if (isAdminMember(metadata, sender)) return false;

  const botId = cleanDigits(sock.user?.id);
  const botLid = cleanDigits(sock.user?.lid);
  const botAdmin = metadata.participants.some((p) => {
    const pNum = cleanDigits(p.id);
    const pLid = cleanDigits(p.lid);
    return ((botId && pNum === botId) || (botLid && pLid === botLid)) && (p.admin === 'admin' || p.admin === 'superadmin');
  });

  let violationReason = null;

  if (groupCfg.antiLink && containsLink(bodyText) && !isBotMentioned(msg, sock)) {
    violationReason = 'إرسال لينك';
  } else if (groupCfg.antiBadWords && containsBadWord(bodyText)) {
    violationReason = 'استخدام لفظ مسيء';
  }

  if (!violationReason) return false;

  await sock.sendMessage(chatJid, { delete: msg.key }).catch(() => {});

  const warnKey = senderNum || sender;
  const currentWarns = (groupCfg.warnings[warnKey] || 0) + 1;
  groupCfg.warnings[warnKey] = currentWarns;
  saveData();

  if (currentWarns >= 5) {
    groupCfg.warnings[warnKey] = 0;
    saveData();

    if (botAdmin) {
      await sock.groupParticipantsUpdate(chatJid, [sender], 'remove').catch(() => {});
      await sock.sendMessage(chatJid, {
        text: `وصل للإنذار رقم 5 بسبب (${violationReason}) وتم طرده.`,
        mentions: [sender]
      });
    } else {
      await sock.sendMessage(chatJid, {
        text: `وصل للإنذار رقم 5، لكن مش هعرف انفذ الامر لاني مش مشرف.`,
        mentions: [sender]
      });
    }
    return true;
  }

  await sock.sendMessage(chatJid, {
    text: `إنذار (${currentWarns}/5) بسبب (${violationReason}).`,
    mentions: [sender]
  });

  return true;
}

module.exports = {
  handleProtectionCommand,
  applyGroupProtection,
  reloadBadWords
};
EOF
    
