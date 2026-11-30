cat << 'EOF' > moderation.js
const { getGroupConfig, saveData, reactSuccess, reactFail, reactSearch } = require('./state');

const EGYPT_MOBILE_PREFIXES = ['2010', '2011', '2012', '2015'];

function cleanDigits(val) {
  return String(val || '').split(':')[0].split('@')[0].replace(/[^\d]/g, '');
}

function normalizeJid(input) {
  if (!input) return null;
  let cleaned = String(input).replace(/[^\d]/g, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('01') && cleaned.length === 11) {
    cleaned = '2' + cleaned;
  }
  return `${cleaned}@s.whatsapp.net`;
}

function extractTargetJids(msg) {
  const targets = new Set();
  const ctx = msg.message?.extendedTextMessage?.contextInfo;

  if (Array.isArray(ctx?.mentionedJid)) {
    for (const jid of ctx.mentionedJid) {
      if (jid) targets.add(jid);
    }
  }

  if (ctx?.participant) {
    targets.add(ctx.participant);
  }

  return Array.from(targets);
}

async function isBotGroupAdmin(sock, groupJid) {
  const metadata = await sock.groupMetadata(groupJid);
  const botId = cleanDigits(sock.user?.id);
  const botLid = cleanDigits(sock.user?.lid);

  const participant = metadata.participants.find((p) => {
    const pNum = cleanDigits(p.id);
    const pLid = cleanDigits(p.lid);
    return (botId && pNum === botId) || (botLid && pLid === botLid);
  });

  return {
    metadata,
    isAdmin: Boolean(participant && (participant.admin === 'admin' || participant.admin === 'superadmin'))
  };
}

function isSenderAdminOrOwner(msg, metadata, ownerJid) {
  const sender = msg.key.participant || msg.key.remoteJid;
  const senderNum = cleanDigits(sender);
  const ownerNum = cleanDigits(ownerJid);
  if ((senderNum && senderNum === ownerNum) || msg.key.fromMe) return true;

  const participant = metadata.participants.find((p) => {
    const pNum = cleanDigits(p.id);
    const pLid = cleanDigits(p.lid);
    return (senderNum && pNum === senderNum) || (senderNum && pLid === senderNum);
  });

  return Boolean(participant && (participant.admin === 'admin' || participant.admin === 'superadmin'));
}

async function handleModerationCommand({ sock, msg, chatJid, command, argsText, ownerJid }) {
  if (!chatJid.endsWith('@g.us')) {
    await reactFail(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'الأمر ده مخصص للجروبات فقط.' }, { quoted: msg });
    return true;
  }

  const { metadata, isAdmin: botIsAdmin } = await isBotGroupAdmin(sock, chatJid);
  const senderAllowed = isSenderAdminOrOwner(msg, metadata, ownerJid);

  if (!senderAllowed) {
    await reactFail(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'الأمر ده للمشرفين فقط.' }, { quoted: msg });
    return true;
  }

  const groupCfg = getGroupConfig(chatJid);
  const targets = extractTargetJids(msg);

  const adminRequiredCommands = ['.طرد', '.رفع', '.كتم', 'فك', '.خرج', '.طرد الكل', '.رابط'];
  if (adminRequiredCommands.includes(command) && !botIsAdmin) {
    await reactFail(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'مش هعرف انفذ الامر لاني مش مشرف' }, { quoted: msg });
    return true;
  }

  if (command === '.طرد') {
    if (!targets.length) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'منشن الشخص أو رد على رسالته الأول.' }, { quoted: msg });
      return true;
    }
    await sock.groupParticipantsUpdate(chatJid, targets, 'remove');
    await reactSuccess(sock, chatJid, msg.key);
    return true;
  }

  if (command === '.رفع') {
    if (!targets.length) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'منشن الشخص أو رد على رسالته لرفعه مشرف.' }, { quoted: msg });
      return true;
    }
    await sock.groupParticipantsUpdate(chatJid, targets, 'promote');
    await reactSuccess(sock, chatJid, msg.key);
    return true;
  }

  if (command === '.كتم') {
    if (!targets.length) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'منشن الشخص أو رد على رسالته لكتمه.' }, { quoted: msg });
      return true;
    }
    for (const jid of targets) {
      if (!groupCfg.muted.includes(jid)) {
        groupCfg.muted.push(jid);
      }
    }
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'تم كتم العضو في الروم.' }, { quoted: msg });
    return true;
  }

  if (command === 'فك') {
    if (!targets.length) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'منشن الشخص أو رد على رسالته لفك الكتم.' }, { quoted: msg });
      return true;
    }
    const targetNums = new Set(targets.map((j) => cleanDigits(j)));
    groupCfg.muted = groupCfg.muted.filter((jid) => !targetNums.has(cleanDigits(jid)));
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: 'تم فك الكتم، يقدر يتكلم عادي.' }, { quoted: msg });
    return true;
  }

  if (command === '.خرج') {
    await reactSearch(sock, chatJid, msg.key);
    const botNum = cleanDigits(sock.user?.id);
    const ownerNum = cleanDigits(ownerJid);
    const toRemove = [];

    for (const p of metadata.participants) {
      if (p.admin === 'admin' || p.admin === 'superadmin') continue;
      const num = cleanDigits(p.id);
      if (!num || num === botNum || num === ownerNum) continue;

      const isEgyptianValid = EGYPT_MOBILE_PREFIXES.some((prefix) => num.startsWith(prefix) && num.length === 12);
      const hasUsername = Boolean(p.notify || p.username);

      if (!isEgyptianValid && !hasUsername) {
        toRemove.push(p.id);
      }
    }

    if (!toRemove.length) {
      await reactSuccess(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'مفيش أرقام فيك مطابقة لشروط الطرد.' }, { quoted: msg });
      return true;
    }

    await sock.groupParticipantsUpdate(chatJid, toRemove, 'remove');
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: `تم إخراج ${toRemove.length} عضو مطابق للشرط.` }, { quoted: msg });
    return true;
  }

  if (command === '.طرد الكل') {
    const botNum = cleanDigits(sock.user?.id);
    const ownerNum = cleanDigits(ownerJid);
    const everyone = metadata.participants
      .map((p) => p.id)
      .filter((jid) => {
        const n = cleanDigits(jid);
        return n && n !== botNum && n !== ownerNum;
      });

    if (!everyone.length) {
      await reactFail(sock, chatJid, msg.key);
      return true;
    }

    await sock.groupParticipantsUpdate(chatJid, everyone, 'remove');
    await reactSuccess(sock, chatJid, msg.key);
    return true;
  }

  if (command === '.بروفايل') {
    await reactSearch(sock, chatJid, msg.key);
    const target = targets[0] || normalizeJid(argsText);
    if (!target) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'منشن الشخص أو رد على رسالته لجلب صورته.' }, { quoted: msg });
      return true;
    }

    try {
      const ppUrl = await sock.profilePictureUrl(target, 'image');
      await sock.sendMessage(chatJid, { image: { url: ppUrl } }, { quoted: msg });
      await reactSuccess(sock, chatJid, msg.key);
    } catch {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'مش ظاهر صورة بروفايل للرقم ده.' }, { quoted: msg });
    }
    return true;
  }

  if (command === '.رابط') {
    await reactSearch(sock, chatJid, msg.key);
    const code = await sock.groupInviteCode(chatJid);
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: `https://chat.whatsapp.com/${code}` }, { quoted: msg });
    return true;
  }

  return false;
}

module.exports = {
  handleModerationCommand,
  extractTargetJids,
  normalizeJid,
  cleanDigits
};
EOF
        
