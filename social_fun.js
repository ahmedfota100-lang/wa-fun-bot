cat << 'EOF' > social_fun.js
const { state, saveData, getGroupConfig, reactSuccess, reactFail, reactSearch } = require('./state');
const { extractTargetJids, normalizeJid, cleanDigits } = require('./moderation');
const { frameBox, formatStatusUI, formatPingUI, formatMentionUI } = require('./ui');

const INSULT_REPLIES = [
  'يبن العرص -وطي العب ف طيزك يكسمك 😍',
  'سموني ليعب من ساعت م لعبت ف طيز كسمك 😍',
  'يبن منيوكه 😍',
  'يبن الاحبه 😍',
  'يبن مرا متناكه 😍',
  'نام علي بطنك يبن فاجره زي م امك نامت علي بطنها امبارح يكسمك 😍',
  'تعالي اعملي بلوجوب يكسمك ولو مش بتعرف اتعلم من امك عملتلي قبل كدا',
  'اسكت يبن ميتين الكلب ي خول يبن الاحبه 😍',
  'يبن شرموطه حطيت فكسمك فوطه 😍',
  'بس يبن لبوع كفايه اللبوه امك لفت مصر كلها عشان تلاقي حد يركبها يبن مركوبه 😍'
];

const FUN_QUOTES = [
  'وضعك النهاردة محتاج قهوة تقيلة وروقان تام ☕🔥',
  'حظك في الروم ده عالي بس خليك واخد بالك من اللينكات 😄',
  'تحدي سريع: اكتب كلمة "بوت" في 3 ثواني من غير غلط ⚡',
  'نسبة الروقان عندك النهاردة: 94% 😎',
  'لو الكورة في الجون، فالإبداع في الكود 🎯'
];

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function getSenderJid(msg) {
  return msg.key.participant || msg.key.remoteJid;
}

function sameUserNum(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const da = cleanDigits(a);
  const db = cleanDigits(b);
  return Boolean(da && db && da === db);
}

function isOwnerSender(msg, ownerJid) {
  const senderNum = cleanDigits(getSenderJid(msg));
  return (senderNum && senderNum === cleanDigits(ownerJid)) || msg.key.fromMe;
}

function isUserPermitted(msg, ownerJid) {
  if (isOwnerSender(msg, ownerJid)) return true;
  if (state.mode === 'public') return true;

  const senderNum = cleanDigits(getSenderJid(msg));
  return state.allowedUsers.some((u) => cleanDigits(u) === senderNum);
}

function extractPhoneFromJidOrText(targetJid, argsText, metadata) {
  if (targetJid) {
    if (metadata?.participants) {
      const found = metadata.participants.find(
        (p) => p.id === targetJid || p.lid === targetJid || sameUserNum(p.id, targetJid) || sameUserNum(p.lid, targetJid)
      );
      if (found?.id && !found.id.endsWith('@lid')) {
        return cleanDigits(found.id);
      }
      if (found?.pn) {
        return String(found.pn).replace(/[^\d]/g, '');
      }
    }
    if (!targetJid.endsWith('@lid')) {
      return cleanDigits(targetJid);
    }
  }

  const cleanedText = (argsText || '').replace(/^@/, '').trim();
  if (metadata?.participants && cleanedText) {
    const byName = metadata.participants.find(
      (p) =>
        (p.notify && p.notify.toLowerCase().includes(cleanedText.toLowerCase())) ||
        (p.username && p.username.toLowerCase() === cleanedText.toLowerCase())
    );
    if (byName?.id && !byName.id.endsWith('@lid')) {
      return cleanDigits(byName.id);
    }
  }

  const digits = cleanedText.replace(/[^\d]/g, '');
  return digits || null;
}

async function handleAutoRoastReply({ sock, msg, chatJid }) {
  if (msg.key.fromMe) return false;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  if (!senderJid) return false;

  const cfg = getGroupConfig(chatJid);
  if (!Array.isArray(cfg.autoRoastTargets) || !cfg.autoRoastTargets.length) {
    return false;
  }

  let matchedTarget = cfg.autoRoastTargets.find((t) => sameUserNum(t, senderJid));

  if (!matchedTarget && chatJid.endsWith('@g.us')) {
    const meta = await sock.groupMetadata(chatJid).catch(() => null);
    const senderPart = meta?.participants?.find((p) => p.id === senderJid || p.lid === senderJid);
    if (senderPart) {
      matchedTarget = cfg.autoRoastTargets.find(
        (t) =>
          (senderPart.id && sameUserNum(t, senderPart.id)) ||
          (senderPart.lid && sameUserNum(t, senderPart.lid)) ||
          (senderPart.pn && sameUserNum(t, senderPart.pn))
      );
    }
  }

  if (!matchedTarget) return false;

  const replyLine = pickRandom(INSULT_REPLIES);
  const senderNum = cleanDigits(senderJid) || senderJid.split('@')[0];

  await sock.sendMessage(chatJid, {
    text: `@${senderNum} ${replyLine}`,
    mentions: [senderJid]
  }, { quoted: msg });

  return true;
}

async function handleSocialAndFunCommand({ sock, msg, chatJid, command, argsText, ownerJid }) {
  const isOwner = isOwnerSender(msg, ownerJid);
  const targets = extractTargetJids(msg);
  const isGroup = chatJid.endsWith('@g.us');

  if (command === '.عام') {
    if (!isOwner) {
      await reactFail(sock, chatJid, msg.key);
      return true;
    }
    state.mode = 'public';
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: frameBox('تغيير الوضع', ['🌐 تم تفعيل *الوضع العام* (الكل يقدر يستخدم البوت).'])
    }, { quoted: msg });
    return true;
  }

  if (command === '.خاص') {
    if (!isOwner) {
      await reactFail(sock, chatJid, msg.key);
      return true;
    }
    state.mode = 'private';
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: frameBox('تغيير الوضع', ['🔒 تم تفعيل *الوضع الخاص* (المالك والمسموح لهم فقط).'])
    }, { quoted: msg });
    return true;
  }

  if (command === '.سماح') {
    if (!isOwner) {
      await reactFail(sock, chatJid, msg.key);
      return true;
    }
    const listToAdd = targets.length ? targets : [normalizeJid(argsText)].filter(Boolean);
    if (!listToAdd.length) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'منشن الشخص أو رد على رسالته أو اكتب رقمه للسماح له.' }, { quoted: msg });
      return true;
    }
    for (const jid of listToAdd) {
      if (!state.allowedUsers.some((u) => sameUserNum(u, jid))) {
        state.allowedUsers.push(jid);
      }
    }
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: frameBox('قائمة السماح', ['✅ تم السماح للرقم باستخدام البوت حتى في الوضع الخاص.'])
    }, { quoted: msg });
    return true;
  }

  if (command === '.منع') {
    if (!isOwner) {
      await reactFail(sock, chatJid, msg.key);
      return true;
    }
    const listToRemove = targets.length ? targets : [normalizeJid(argsText)].filter(Boolean);
    if (!listToRemove.length) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'منشن الشخص أو رد على رسالته أو اكتب رقمه لمنعه.' }, { quoted: msg });
      return true;
    }
    const removeNums = new Set(listToRemove.map((j) => cleanDigits(j)));
    state.allowedUsers = state.allowedUsers.filter((j) => !removeNums.has(cleanDigits(j)));
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: frameBox('قائمة المنع', ['🚫 تم منع الرقم من استخدام البوت في الوضع الخاص.'])
    }, { quoted: msg });
    return true;
  }

  if (!isUserPermitted(msg, ownerJid)) {
    await reactFail(sock, chatJid, msg.key);
    return true;
  }

  if (command === 'حاله البوت') {
    const groupCfg = getGroupConfig(chatJid);
    const statusText = formatStatusUI({
      mode: state.mode,
      allowedCount: state.allowedUsers.length,
      notesCount: Object.keys(state.notes).length,
      isGroup,
      groupCfg
    });

    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: statusText }, { quoted: msg });
    return true;
  }

  if (command === '.بنج') {
    const start = Date.now();
    await reactSearch(sock, chatJid, msg.key);
    const ms = Date.now() - start;
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: formatPingUI(ms) }, { quoted: msg });
    return true;
  }

  if (command === '.تست') {
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: frameBox('اختبار النظام', ['✅ البوت شغال بكفاءة وجاهز لأي أمر.'])
    }, { quoted: msg });
    return true;
  }

  if (command === '.منشن' || command === '.منشن ادمن' || command === '.متصلين') {
    if (!isGroup) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'أوامر المنشن خاصة بالجروبات فقط.' }, { quoted: msg });
      return true;
    }
    await reactSearch(sock, chatJid, msg.key);
    const metadata = await sock.groupMetadata(chatJid);

    let list = metadata.participants.map((p) => p.id);
    let title = 'منشن للجميع';
    let badge = '📣';

    if (command === '.منشن ادمن') {
      list = metadata.participants
        .filter((p) => p.admin === 'admin' || p.admin === 'superadmin')
        .map((p) => p.id);
      title = 'منشن للمشرفين';
      badge = '🛡️';
    } else if (command === '.متصلين') {
      title = 'منشن للأعضاء المتواجدين';
      badge = '🟢';
    }

    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: formatMentionUI(title, badge, list),
      mentions: list
    }, { quoted: msg });
    return true;
  }

  if (command === '.رقمه') {
    await reactSearch(sock, chatJid, msg.key);
    const metadata = isGroup ? await sock.groupMetadata(chatJid).catch(() => null) : null;
    const phone = extractPhoneFromJidOrText(targets[0], argsText, metadata);

    if (!phone) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'تعذر استخراج الرقم (قد يكون الحساب مخفي أو يستخدم معرف LID فقط).' }, { quoted: msg });
      return true;
    }

    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: frameBox('بيانات الرقم', [`📱 *الرقم:* \`${phone}\``])
    }, { quoted: msg });
    return true;
  }

  if (command === '.سجل') {
    const quotedText =
      msg.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation ||
      msg.message?.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.text ||
      '';

    const parts = (argsText || '').trim().split(/\s+/);
    const noteName = parts[0];
    const inlineValue = parts.slice(1).join(' ').trim();
    const noteValue = inlineValue || quotedText;

    if (!noteName || !noteValue) {
      await reactFail(sock, chatJid, msg.key);
      await sock.sendMessage(chatJid, { text: 'اكتب: .سجل اسم_التسجيل النص أو رد على رسالة.' }, { quoted: msg });
      return true;
    }

    state.notes[noteName] = noteValue;
    saveData();
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: frameBox('حفظ تسجيل', [`📌 تم حفظ التسجيل باسم: *${noteName}*`, `▶️ للاستدعاء اكتب: \`.${noteName}\``])
    }, { quoted: msg });
    return true;
  }

  const cleanCmdNoDot = command.startsWith('.') ? command.slice(1) : '';
  if (cleanCmdNoDot && Object.prototype.hasOwnProperty.call(state.notes, cleanCmdNoDot)) {
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, { text: state.notes[cleanCmdNoDot] }, { quoted: msg });
    return true;
  }

  if (command === '.اشتم' || command === 'اشتم' || command === '.اشتم شات') {
    const replyLine = pickRandom(INSULT_REPLIES);
    const ctx = msg.message?.extendedTextMessage?.contextInfo || {};
    const quotedParticipant = ctx.participant || null;
    const mentionedList = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid.filter(Boolean) : [];
    const targetJid = mentionedList[0] || quotedParticipant || targets[0] || normalizeJid(argsText);

    const cfg = getGroupConfig(chatJid);
    if (targetJid) {
      const idsToSave = new Set([targetJid]);
      if (isGroup) {
        const meta = await sock.groupMetadata(chatJid).catch(() => null);
        const foundPart = meta?.participants?.find(
          (p) => p.id === targetJid || p.lid === targetJid || sameUserNum(p.id, targetJid) || sameUserNum(p.lid, targetJid)
        );
        if (foundPart) {
          if (foundPart.id) idsToSave.add(foundPart.id);
          if (foundPart.lid) idsToSave.add(foundPart.lid);
          if (foundPart.pn) idsToSave.add(foundPart.pn);
        }
      }
      for (const idItem of idsToSave) {
        if (!cfg.autoRoastTargets.some((t) => sameUserNum(t, idItem) || t === idItem)) {
          cfg.autoRoastTargets.push(idItem);
        }
      }
      saveData();
    }

    await reactSuccess(sock, chatJid, msg.key);
    if (targetJid) {
      const targetNum = cleanDigits(targetJid) || targetJid.split('@')[0];
      await sock.sendMessage(chatJid, {
        text: `@${targetNum} ${replyLine}`,
        mentions: [targetJid]
      }, { quoted: msg });
    } else {
      await sock.sendMessage(chatJid, { text: replyLine }, { quoted: msg });
    }
    return true;
  }

  if (command === '.ايقاف') {
    const cfg = getGroupConfig(chatJid);
    const ctx = msg.message?.extendedTextMessage?.contextInfo || {};
    const quotedParticipant = ctx.participant || null;
    const mentionedList = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid.filter(Boolean) : [];
    const specificTargets = [...mentionedList, ...(quotedParticipant ? [quotedParticipant] : []), ...targets];

    if (specificTargets.length) {
      cfg.autoRoastTargets = cfg.autoRoastTargets.filter(
        (t) => !specificTargets.some((sp) => sameUserNum(t, sp) || t === sp)
      );
    } else {
      cfg.autoRoastTargets = [];
    }
    saveData();

    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: frameBox('إيقاف الرد التلقائي', ['🛑 تم إيقاف الرد التلقائي.'])
    }, { quoted: msg });
    return true;
  }

  if (command === '.ترفيه' || command === '.نكته' || command === '.حظ' || command === '.تحدي') {
    await reactSearch(sock, chatJid, msg.key);
    await reactSuccess(sock, chatJid, msg.key);
    await sock.sendMessage(chatJid, {
      text: frameBox('ركن الترفيه', [pickRandom(FUN_QUOTES)])
    }, { quoted: msg });
    return true;
  }

  return false;
}

module.exports = {
  handleSocialAndFunCommand,
  handleAutoRoastReply
};
EOF
                                                                                                        
