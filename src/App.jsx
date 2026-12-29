import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Tv,
  Smartphone,
  Search,
  Settings,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  Bell,
  CheckCircle2,
  Megaphone,
  Plus,
  Trash2,
  Clock,
  Building2,
  Stethoscope,
  DoorOpen,
  Ticket,
  RefreshCw,
  Edit3,
  Save,
  AlertCircle,
  Sparkles,
  Wifi,
  WifiOff,
  X,
  Activity,
  History,
  Timer,
  BarChart3,
  Info,
  Globe,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  QrCode,
  Share2,
  ExternalLink,
  Copy,
  Monitor
} from 'lucide-react';

import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInAnonymously,
  signInWithCustomToken,
  onAuthStateChanged
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  setDoc,
  onSnapshot,
  collection
} from 'firebase/firestore';

// ============================================================================
// FIREBASE INITIALIZATION + LOCAL TAB SYNCHRONIZATION (BROADCAST CHANNEL)
// ============================================================================
let app = null;
let auth = null;
let db = null;
const appId = typeof __app_id !== 'undefined' ? __app_id : 'qlinikcall-saas-en-v3';

try {
  if (typeof __firebase_config !== 'undefined' && __firebase_config) {
    const firebaseConfig = JSON.parse(__firebase_config);
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
  }
} catch (err) {
  console.warn('Local offline sync mode activated:', err);
}

const LOCAL_STORAGE_PREFIX = 'qlinikcall_realtime_en_v3_';

// ============================================================================
// REAL-TIME DURATION & CLOCK FORMATTERS (ENGLISH)
// ============================================================================
const formatStopwatch = (totalSeconds) => {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
};

const formatDurationEN = (totalSeconds) => {
  const sec = Math.max(0, Math.round(totalSeconds));
  if (sec < 60) return `${sec} sec`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (rem === 0) return `${mins} min`;
  return `${mins}m ${rem}s`;
};

const formatClockTimeEN = (timestampMs) => {
  if (!timestampMs) return '-';
  return new Date(timestampMs).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit'
  });
};

// ============================================================================
// SELF-CONTAINED ISO/IEC 18004 QR CODE SVG GENERATOR (FOR TV & PATIENT PHONES)
// ============================================================================
const QR_VERSIONS_L = [
  null,
  { ver: 1, total: 26, eccPerBlock: 7, blocks: [19], align: [] },
  { ver: 2, total: 44, eccPerBlock: 10, blocks: [34], align: [6, 18] },
  { ver: 3, total: 70, eccPerBlock: 15, blocks: [55], align: [6, 22] },
  { ver: 4, total: 100, eccPerBlock: 20, blocks: [80], align: [6, 26] },
  { ver: 5, total: 134, eccPerBlock: 26, blocks: [108], align: [6, 30] },
  { ver: 6, total: 172, eccPerBlock: 18, blocks: [68, 68], align: [6, 34] },
  { ver: 7, total: 196, eccPerBlock: 20, blocks: [78, 78], align: [6, 22, 38] },
  { ver: 8, total: 242, eccPerBlock: 24, blocks: [97, 97], align: [6, 24, 42] },
  { ver: 9, total: 292, eccPerBlock: 30, blocks: [116, 116], align: [6, 26, 46] },
  { ver: 10, total: 346, eccPerBlock: 18, blocks: [68, 68, 69, 69], align: [6, 28, 50] }
];

const generateQrMatrix = (rawText) => {
  try {
    const encoder = new TextEncoder();
    let bytes = Array.from(encoder.encode(String(rawText || 'https://qlinikcall.app')));
    if (bytes.length > 270) {
      bytes = bytes.slice(0, 270);
    }

    let cfg = null;
    for (let v = 1; v <= 10; v++) {
      const candidate = QR_VERSIONS_L[v];
      const dataCap = candidate.blocks.reduce((a, b) => a + b, 0);
      const headerBytes = v >= 10 ? 3 : 2;
      if (bytes.length <= dataCap - headerBytes) {
        cfg = candidate;
        break;
      }
    }
    if (!cfg) cfg = QR_VERSIONS_L[10];

    const dataCapacity = cfg.blocks.reduce((a, b) => a + b, 0);
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    // Byte mode indicator (0100) + character count
    pushBits(0b0100, 4);
    pushBits(bytes.length, cfg.ver >= 10 ? 16 : 8);
    bytes.forEach((b) => pushBits(b, 8));

    const maxBits = dataCapacity * 8;
    pushBits(0, Math.min(4, Math.max(0, maxBits - bits.length)));
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      dataCodewords.push(byte);
    }
    let padToggle = true;
    while (dataCodewords.length < dataCapacity) {
      dataCodewords.push(padToggle ? 0xec : 0x11);
      padToggle = !padToggle;
    }

    // GF(256) tables for Reed-Solomon ECC
    const gfExp = new Uint8Array(512);
    const gfLog = new Uint8Array(256);
    let x = 1;
    for (let i = 0; i < 255; i++) {
      gfExp[i] = x;
      gfLog[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) gfExp[i] = gfExp[i - 255];
    const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : gfExp[gfLog[a] + gfLog[b]]);

    // Generator polynomial
    let gen = [1];
    for (let i = 0; i < cfg.eccPerBlock; i++) {
      const next = new Array(gen.length + 1).fill(0);
      const factor = gfExp[i];
      for (let j = 0; j < gen.length; j++) {
        next[j] ^= gen[j];
        next[j + 1] ^= gfMul(gen[j], factor);
      }
      gen = next;
    }

    const dataBlocks = [];
    const eccBlocks = [];
    let offset = 0;
    cfg.blocks.forEach((bLen) => {
      const block = dataCodewords.slice(offset, offset + bLen);
      offset += bLen;
      dataBlocks.push(block);

      const rem = new Uint8Array(cfg.eccPerBlock);
      block.forEach((byte) => {
        const lead = byte ^ rem[0];
        for (let k = 0; k < cfg.eccPerBlock - 1; k++) rem[k] = rem[k + 1];
        rem[cfg.eccPerBlock - 1] = 0;
        for (let k = 0; k < cfg.eccPerBlock; k++) {
          rem[k] ^= gfMul(gen[k + 1], lead);
        }
      });
      eccBlocks.push(Array.from(rem));
    });

    const interleaved = [];
    const maxBlockLen = Math.max(...cfg.blocks);
    for (let i = 0; i < maxBlockLen; i++) {
      dataBlocks.forEach((b) => {
        if (i < b.length) interleaved.push(b[i]);
      });
    }
    for (let i = 0; i < cfg.eccPerBlock; i++) {
      eccBlocks.forEach((eb) => interleaved.push(eb[i]));
    }

    const size = cfg.ver * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));

    const setFunc = (r, c, val) => {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        modules[r][c] = Boolean(val);
        isFunc[r][c] = true;
      }
    };

    const drawFinder = (topR, leftC) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const mx = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          const dark = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 && (mx === 3 || mx <= 1);
          setFunc(topR + dr, leftC + dc, dark);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
      if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
    }

    const alignCoords = cfg.align;
    for (let i = 0; i < alignCoords.length; i++) {
      for (let j = 0; j < alignCoords.length; j++) {
        if (
          (i === 0 && j === 0) ||
          (i === 0 && j === alignCoords.length - 1) ||
          (i === alignCoords.length - 1 && j === 0)
        ) {
          continue;
        }
        const cr = alignCoords[i];
        const cc = alignCoords[j];
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }

    // Reserve format areas + dark module
    for (let i = 0; i <= 8; i++) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (!isFunc[i][8]) setFunc(i, 8, false);
    }
    for (let i = 0; i < 8; i++) {
      setFunc(8, size - 1 - i, false);
      setFunc(size - 1 - i, 8, false);
    }
    setFunc(size - 8, 8, true);

    // Version info for Version >= 7
    if (cfg.ver >= 7) {
      let rem = cfg.ver << 12;
      for (let i = 5; i >= 0; i--) {
        if (rem & (1 << (i + 12))) rem ^= 0x1f25 << i;
      }
      const vInfo = (cfg.ver << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = (vInfo >> i) & 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(b, a, bit);
        setFunc(a, b, bit);
      }
    }

    // Place data bits & apply Mask 0 ((r + c) % 2 === 0)
    const allBits = [];
    interleaved.forEach((cw) => {
      for (let b = 7; b >= 0; b--) allBits.push((cw >> b) & 1);
    });

    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? size - 1 - vert : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (!isFunc[r][c]) {
            const bit = bitIdx < allBits.length ? Boolean(allBits[bitIdx++]) : false;
            modules[r][c] = (r + c) % 2 === 0 ? !bit : bit;
          }
        }
      }
      upward = !upward;
    }

    // Format Info for Level L (01) + Mask 0 (000) => 0x77C4
    const fmt = 0x77c4;
    const tlCoords = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    for (let i = 0; i < 15; i++) {
      const bit = Boolean((fmt >> (14 - i)) & 1);
      modules[tlCoords[i][0]][tlCoords[i][1]] = bit;
    }
    for (let k = 0; k < 7; k++) {
      modules[size - 1 - k][8] = Boolean((fmt >> (14 - k)) & 1);
    }
    for (let k = 0; k < 8; k++) {
      modules[8][size - 8 + k] = Boolean((fmt >> (7 - k)) & 1);
    }

    return modules;
  } catch (e) {
    console.warn('QR matrix fallback:', e);
    return null;
  }
};

const QrCodeSvg = ({ value, size = 136, className = '' }) => {
  const matrix = useMemo(() => generateQrMatrix(value), [value]);
  if (!matrix) return null;
  const count = matrix.length;
  const quiet = 2;
  const viewSize = count + quiet * 2;

  return (
    <svg
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={`bg-white rounded-xl ${className}`}
      aria-label="Patient Queue QR Code"
    >
      <rect width={viewSize} height={viewSize} fill="#ffffff" />
      {matrix.map((row, r) =>
        row.map((cell, c) =>
          cell ? (
            <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width={1} height={1} fill="#020617" />
          ) : null
        )
      )}
    </svg>
  );
};

// ============================================================================
// INITIAL SEED DATA - 8 ROOMS, 8 ACTIVE CALLS (1009-1016),
// 8 ACTUAL COMPLETED RECORDS (1001-1008) & WAITING QUEUE (1017-1024)
// ============================================================================
const createDefaultClinicData = (
  slug = 'specialist-clinic-1',
  customName = 'Specialist Clinic 1'
) => {
  const now = Date.now();
  const isDefault = slug === 'specialist-clinic-1';

  const rooms = [
    { id: 'r1', roomNumber: 'Room 1', doctorName: 'Dr. Ahmad Faiz', active: true },
    { id: 'r2', roomNumber: 'Room 2', doctorName: 'Dr. Siti Nurhaliza', active: true },
    { id: 'r3', roomNumber: 'Room 3', doctorName: 'Dr. Tan Wei Ming', active: true },
    { id: 'r4', roomNumber: 'Room 4', doctorName: 'Dr. Kavitha Devi', active: true },
    { id: 'r5', roomNumber: 'Room 5', doctorName: 'Dr. Amirul Hakim', active: true },
    { id: 'r6', roomNumber: 'Room 6', doctorName: 'Dr. Nurul Izzah', active: true },
    { id: 'r7', roomNumber: 'Room 7', doctorName: 'Dr. Chong Kar Wai', active: true },
    { id: 'r8', roomNumber: 'Room 8', doctorName: 'Dr. Rajesh Kumar', active: true }
  ];

  // 8 completed consultations today (1001 - 1008) with actual timestamps
  const completedLogs = isDefault
    ? [
        {
          id: 'done_1001',
          number: '1001',
          roomId: 'r1',
          roomNumber: 'Room 1',
          doctorName: 'Dr. Ahmad Faiz',
          issuedAt: now - 38 * 60000,
          calledAt: now - 24 * 60000,
          completedAt: now - 24 * 60000 + 435 * 1000, // 7m 15s
          durationSeconds: 435
        },
        {
          id: 'done_1002',
          number: '1002',
          roomId: 'r2',
          roomNumber: 'Room 2',
          doctorName: 'Dr. Siti Nurhaliza',
          issuedAt: now - 36 * 60000,
          calledAt: now - 22 * 60000,
          completedAt: now - 22 * 60000 + 520 * 1000, // 8m 40s
          durationSeconds: 520
        },
        {
          id: 'done_1003',
          number: '1003',
          roomId: 'r3',
          roomNumber: 'Room 3',
          doctorName: 'Dr. Tan Wei Ming',
          issuedAt: now - 34 * 60000,
          calledAt: now - 20 * 60000,
          completedAt: now - 20 * 60000 + 610 * 1000, // 10m 10s
          durationSeconds: 610
        },
        {
          id: 'done_1004',
          number: '1004',
          roomId: 'r4',
          roomNumber: 'Room 4',
          doctorName: 'Dr. Kavitha Devi',
          issuedAt: now - 32 * 60000,
          calledAt: now - 19 * 60000,
          completedAt: now - 19 * 60000 + 760 * 1000, // 12m 40s
          durationSeconds: 760
        },
        {
          id: 'done_1005',
          number: '1005',
          roomId: 'r5',
          roomNumber: 'Room 5',
          doctorName: 'Dr. Amirul Hakim',
          issuedAt: now - 30 * 60000,
          calledAt: now - 18 * 60000,
          completedAt: now - 18 * 60000 + 490 * 1000, // 8m 10s
          durationSeconds: 490
        },
        {
          id: 'done_1006',
          number: '1006',
          roomId: 'r6',
          roomNumber: 'Room 6',
          doctorName: 'Dr. Nurul Izzah',
          issuedAt: now - 28 * 60000,
          calledAt: now - 16 * 60000,
          completedAt: now - 16 * 60000 + 645 * 1000, // 10m 45s
          durationSeconds: 645
        },
        {
          id: 'done_1007',
          number: '1007',
          roomId: 'r7',
          roomNumber: 'Room 7',
          doctorName: 'Dr. Chong Kar Wai',
          issuedAt: now - 26 * 60000,
          calledAt: now - 15 * 60000,
          completedAt: now - 15 * 60000 + 555 * 1000, // 9m 15s
          durationSeconds: 555
        },
        {
          id: 'done_1008',
          number: '1008',
          roomId: 'r8',
          roomNumber: 'Room 8',
          doctorName: 'Dr. Rajesh Kumar',
          issuedAt: now - 25 * 60000,
          calledAt: now - 14 * 60000,
          completedAt: now - 14 * 60000 + 585 * 1000, // 9m 45s
          durationSeconds: 585
        }
      ]
    : [];

  // 8 active numbers currently displayed on the TV screen (1009 - 1016)
  const activeCalls = isDefault
    ? [
        {
          id: 'c1016',
          number: '1016',
          roomId: 'r8',
          roomNumber: 'Room 8',
          doctorName: 'Dr. Rajesh Kumar',
          issuedAt: now - 15 * 60000,
          calledAt: now - 25 * 1000,
          recallCount: 0
        },
        {
          id: 'c1015',
          number: '1015',
          roomId: 'r7',
          roomNumber: 'Room 7',
          doctorName: 'Dr. Chong Kar Wai',
          issuedAt: now - 16 * 60000,
          calledAt: now - 95 * 1000,
          recallCount: 0
        },
        {
          id: 'c1014',
          number: '1014',
          roomId: 'r6',
          roomNumber: 'Room 6',
          doctorName: 'Dr. Nurul Izzah',
          issuedAt: now - 18 * 60000,
          calledAt: now - 170 * 1000,
          recallCount: 0
        },
        {
          id: 'c1013',
          number: '1013',
          roomId: 'r5',
          roomNumber: 'Room 5',
          doctorName: 'Dr. Amirul Hakim',
          issuedAt: now - 19 * 60000,
          calledAt: now - 245 * 1000,
          recallCount: 0
        },
        {
          id: 'c1012',
          number: '1012',
          roomId: 'r4',
          roomNumber: 'Room 4',
          doctorName: 'Dr. Kavitha Devi',
          issuedAt: now - 21 * 60000,
          calledAt: now - 315 * 1000,
          recallCount: 1
        },
        {
          id: 'c1011',
          number: '1011',
          roomId: 'r3',
          roomNumber: 'Room 3',
          doctorName: 'Dr. Tan Wei Ming',
          issuedAt: now - 22 * 60000,
          calledAt: now - 390 * 1000,
          recallCount: 0
        },
        {
          id: 'c1010',
          number: '1010',
          roomId: 'r2',
          roomNumber: 'Room 2',
          doctorName: 'Dr. Siti Nurhaliza',
          issuedAt: now - 23 * 60000,
          calledAt: now - 460 * 1000,
          recallCount: 0
        },
        {
          id: 'c1009',
          number: '1009',
          roomId: 'r1',
          roomNumber: 'Room 1',
          doctorName: 'Dr. Ahmad Faiz',
          issuedAt: now - 24 * 60000,
          calledAt: now - 530 * 1000,
          recallCount: 0
        }
      ]
    : [];

  // Call timestamp history (for calculating actual average call interval)
  const callHistory = isDefault
    ? [
        { number: '1009', roomNumber: 'Room 1', calledTimestamp: now - 530 * 1000 },
        { number: '1010', roomNumber: 'Room 2', calledTimestamp: now - 460 * 1000 },
        { number: '1011', roomNumber: 'Room 3', calledTimestamp: now - 390 * 1000 },
        { number: '1012', roomNumber: 'Room 4', calledTimestamp: now - 315 * 1000 },
        { number: '1013', roomNumber: 'Room 5', calledTimestamp: now - 245 * 1000 },
        { number: '1014', roomNumber: 'Room 6', calledTimestamp: now - 170 * 1000 },
        { number: '1015', roomNumber: 'Room 7', calledTimestamp: now - 95 * 1000 },
        { number: '1016', roomNumber: 'Room 8', calledTimestamp: now - 25 * 1000 }
      ]
    : [];

  // Waiting queue tickets (1017 - 1024)
  const waitingQueue = isDefault
    ? [
        { id: 'w1017', number: '1017', issuedAt: now - 13 * 60000 },
        { id: 'w1018', number: '1018', issuedAt: now - 11 * 60000 },
        { id: 'w1019', number: '1019', issuedAt: now - 9 * 60000 },
        { id: 'w1020', number: '1020', issuedAt: now - 7 * 60000 },
        { id: 'w1021', number: '1021', issuedAt: now - 5 * 60000 },
        { id: 'w1022', number: '1022', issuedAt: now - 4 * 60000 },
        { id: 'w1023', number: '1023', issuedAt: now - 2 * 60000 },
        { id: 'w1024', number: '1024', issuedAt: now - 1 * 60000 }
      ]
    : [];

  return {
    slug,
    clinicName: customName,
    subtitle: 'Outpatient & Specialist Department',
    baselineMinutes: 10, // Fallback baseline when 0 completed records exist today
    sampleWindowSize: 10, // 5 | 10 | 20 | 9999 (All Today)
    allowQuickTestRecords: true, // Allow >= 2s records for instant live testing
    minDisplaySlots: 8, // At least 8 simultaneous number slots on TV
    showEmptySlots: true,
    largeElderlyFont: true,
    showWaitTimeOnTv: true, // Show/hide Estimated Waiting Time box on TV Display
    showWaitTimeOnPatient: true, // Show/hide Estimated Waiting Time on Patient Portal & Tickets
    staffPin: '1234', // 4-digit PIN required to exit Patient-Only TV / Mobile locked mode
    showQrOnTv: true, // Display scannable QR code on Waiting Room TV for patients' smartphones
    allowPatientSelfTicket: false, // Hide "Take New Ticket" button on locked Patient Smartphones by default
    voiceEnabled: true, // Master switch for voice announcements
    chimeEnabled: true, // Master switch for hospital "Ding-Dong" chime
    voiceLanguage: 'en', // 'en' | 'ms' | 'ar' | 'zh' | 'es' | 'fr' | 'de' | 'ru' | 'ja' | 'ko' | 'hi' | 'ta' | 'it' | 'pt'
    voiceGender: 'female', // 'female' | 'male' | 'any'
    bilingualEnglish: false, // Optional: repeat in English after non-English announcement
    preferredVoiceURI: '', // Empty = auto-select best matching language & gender voice
    voiceRate: 0.88, // Clear, senior-friendly speaking speed
    voicePitch: 1.08, // Natural voice pitch (auto-adjusted for female/male presets)
    voiceVolume: 1.0, // Announcement volume (0.1 - 1.0)
    repeatAnnouncementCount: 1, // Number of times each call is spoken (1x or 2x)
    digitByDigitSpeech: true, // true = digit-by-digit in selected language, false = full number
    announceDoctorName: false, // Option to announce treating doctor's name
    greetingPhrase: 'Attention please.', // Opening phrase
    closingPhrase: 'Thank you.', // Closing phrase
    nextTicketCounter: isDefault ? 1025 : 1001,
    rooms,
    activeCalls,
    waitingQueue,
    completedLogs,
    callHistory,
    completedTotalToday: isDefault ? 8 : 0,
    lastAnnouncement: isDefault
      ? {
          number: '1016',
          roomNumber: 'Room 8',
          doctorName: 'Dr. Rajesh Kumar',
          timestamp: now - 25 * 1000
        }
      : null,
    updatedAt: now
  };
};

// ============================================================================
// HOSPITAL CHIME (WEB AUDIO API) & ENGLISH FEMALE VOICE ENGINE (TTS)
// ============================================================================
const playHospitalChime = (volumeLevel = 1.0) => {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const peakGain = Math.max(0.05, Math.min(0.6, 0.38 * Number(volumeLevel || 1)));

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(659.25, now);
    gain1.gain.setValueAtTime(0.001, now);
    gain1.gain.exponentialRampToValueAtTime(peakGain, now + 0.04);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.7);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(523.25, now + 0.42);
    gain2.gain.setValueAtTime(0.001, now + 0.42);
    gain2.gain.exponentialRampToValueAtTime(peakGain, now + 0.46);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 1.35);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.42);
    osc2.stop(now + 1.4);
  } catch (e) {
    console.warn('Audio chime blocked by browser:', e);
  }
};

// ============================================================================
// MULTILINGUAL & MULTI-GENDER (FEMALE / MALE) WORLD VOICE ENGINE
// ============================================================================
const WORLD_VOICE_LANGUAGES = {
  en: {
    code: 'en',
    label: 'English',
    nativeName: 'English',
    defaultLocale: 'en-US',
    langPrefixes: ['en'],
    rtl: false,
    defaultGreeting: 'Attention please.',
    defaultClosing: 'Thank you.',
    roomWord: 'Room',
    doctorWord: 'Doctor',
    digits: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `Queue number, ${num}. Please proceed to ${room}, for consultation with ${doc}.`
        : `Queue number, ${num}. Please proceed to ${room}.`
  },
  ms: {
    code: 'ms',
    label: 'Malay / Indonesian',
    nativeName: 'Bahasa Melayu',
    defaultLocale: 'ms-MY',
    langPrefixes: ['ms', 'id'],
    rtl: false,
    defaultGreeting: 'Perhatian.',
    defaultClosing: 'Terima kasih.',
    roomWord: 'Bilik',
    doctorWord: 'Doktor',
    digits: ['kosong', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'lapan', 'sembilan'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `Nombor giliran, ${num}. Sila ke ${room}, bersama ${doc}.`
        : `Nombor giliran, ${num}. Sila ke ${room}.`
  },
  ar: {
    code: 'ar',
    label: 'Arabic',
    nativeName: 'العربية',
    defaultLocale: 'ar-SA',
    langPrefixes: ['ar'],
    rtl: true,
    defaultGreeting: 'يرجى الانتباه.',
    defaultClosing: 'شكراً لكم.',
    roomWord: 'غرفة',
    doctorWord: 'الدكتور',
    digits: ['صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'],
    digitSeparator: '، ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `رقم الدور، ${num}. يرجى التوجه إلى ${room}، مع ${doc}.`
        : `رقم الدور، ${num}. يرجى التوجه إلى ${room}.`
  },
  zh: {
    code: 'zh',
    label: 'Chinese (Mandarin)',
    nativeName: '中文 (普通话)',
    defaultLocale: 'zh-CN',
    langPrefixes: ['zh', 'cmn'],
    rtl: false,
    defaultGreeting: '请注意。',
    defaultClosing: '谢谢。',
    roomWord: '诊室',
    doctorWord: '医生',
    digits: ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'],
    digitSeparator: ' ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `请 ${num} 号患者，前往 ${room}，${doc}处就诊。`
        : `请 ${num} 号患者，前往 ${room} 就诊。`
  },
  es: {
    code: 'es',
    label: 'Spanish',
    nativeName: 'Español',
    defaultLocale: 'es-ES',
    langPrefixes: ['es'],
    rtl: false,
    defaultGreeting: 'Atención por favor.',
    defaultClosing: 'Muchas gracias.',
    roomWord: 'Sala',
    doctorWord: 'Doctor',
    digits: ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `Número de turno, ${num}. Por favor diríjase a la ${room}, con ${doc}.`
        : `Número de turno, ${num}. Por favor diríjase a la ${room}.`
  },
  fr: {
    code: 'fr',
    label: 'French',
    nativeName: 'Français',
    defaultLocale: 'fr-FR',
    langPrefixes: ['fr'],
    rtl: false,
    defaultGreeting: 'Attention s’il vous plaît.',
    defaultClosing: 'Merci.',
    roomWord: 'Salle',
    doctorWord: 'Docteur',
    digits: ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `Numéro, ${num}. Veuillez vous rendre à la ${room}, avec ${doc}.`
        : `Numéro, ${num}. Veuillez vous rendre à la ${room}.`
  },
  de: {
    code: 'de',
    label: 'German',
    nativeName: 'Deutsch',
    defaultLocale: 'de-DE',
    langPrefixes: ['de'],
    rtl: false,
    defaultGreeting: 'Achtung bitte.',
    defaultClosing: 'Vielen Dank.',
    roomWord: 'Raum',
    doctorWord: 'Doktor',
    digits: ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `Wartenummer, ${num}. Bitte gehen Sie zu ${room}, bei ${doc}.`
        : `Wartenummer, ${num}. Bitte gehen Sie zu ${room}.`
  },
  ru: {
    code: 'ru',
    label: 'Russian',
    nativeName: 'Русский',
    defaultLocale: 'ru-RU',
    langPrefixes: ['ru'],
    rtl: false,
    defaultGreeting: 'Внимание, пожалуйста.',
    defaultClosing: 'Спасибо.',
    roomWord: 'Кабинет',
    doctorWord: 'Доктор',
    digits: ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `Номер очереди, ${num}. Пожалуйста, пройдите в ${room}, врач ${doc}.`
        : `Номер очереди, ${num}. Пожалуйста, пройдите в ${room}.`
  },
  ja: {
    code: 'ja',
    label: 'Japanese',
    nativeName: '日本語',
    defaultLocale: 'ja-JP',
    langPrefixes: ['ja'],
    rtl: false,
    defaultGreeting: 'ご案内いたします。',
    defaultClosing: 'ありがとうございます。',
    roomWord: '診察室',
    doctorWord: 'ドクター',
    digits: ['ゼロ', 'いち', 'に', 'さん', 'よん', 'ご', 'ろく', 'なな', 'はち', 'きゅう'],
    digitSeparator: '、',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `受付番号、${num}番の方、${room}、${doc}までお越しください。`
        : `受付番号、${num}番の方、${room}へお越しください。`
  },
  ko: {
    code: 'ko',
    label: 'Korean',
    nativeName: '한국어',
    defaultLocale: 'ko-KR',
    langPrefixes: ['ko'],
    rtl: false,
    defaultGreeting: '안내 말씀 드립니다.',
    defaultClosing: '감사합니다.',
    roomWord: '진료실',
    doctorWord: '의사',
    digits: ['공', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `대기번호, ${num}번 환자분, ${room}, ${doc} 진료실로 들어오시기 바랍니다.`
        : `대기번호, ${num}번 환자분, ${room}로 들어오시기 바랍니다.`
  },
  hi: {
    code: 'hi',
    label: 'Hindi',
    nativeName: 'हिन्दी',
    defaultLocale: 'hi-IN',
    langPrefixes: ['hi'],
    rtl: false,
    defaultGreeting: 'कृपया ध्यान दें।',
    defaultClosing: 'धन्यवाद।',
    roomWord: 'कमरा नंबर',
    doctorWord: 'डॉक्टर',
    digits: ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `कतार संख्या, ${num}. कृपया ${room}, ${doc} के पास जाएँ।`
        : `कतार संख्या, ${num}. कृपया ${room} में जाएँ।`
  },
  ta: {
    code: 'ta',
    label: 'Tamil',
    nativeName: 'தமிழ்',
    defaultLocale: 'ta-IN',
    langPrefixes: ['ta'],
    rtl: false,
    defaultGreeting: 'கவனிக்கவும்.',
    defaultClosing: 'நன்றி.',
    roomWord: 'அறை',
    doctorWord: 'மருத்துவர்',
    digits: ['பூஜ்யம்', 'ஒன்று', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐந்து', 'ஆறு', 'ஏழு', 'எட்டு', 'ஒன்பது'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `வரிசை எண், ${num}. தயவுசெய்து ${room}, ${doc} அறைக்குச் செல்லவும்.`
        : `வரிசை எண், ${num}. தயவுசெய்து ${room} க்குச் செல்லவும்.`
  },
  it: {
    code: 'it',
    label: 'Italian',
    nativeName: 'Italiano',
    defaultLocale: 'it-IT',
    langPrefixes: ['it'],
    rtl: false,
    defaultGreeting: 'Attenzione prego.',
    defaultClosing: 'Grazie.',
    roomWord: 'Ambulatorio',
    doctorWord: 'Dottore',
    digits: ['zero', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `Numero, ${num}. Si prega di recarsi in ${room}, con ${doc}.`
        : `Numero, ${num}. Si prega di recarsi in ${room}.`
  },
  pt: {
    code: 'pt',
    label: 'Portuguese',
    nativeName: 'Português',
    defaultLocale: 'pt-BR',
    langPrefixes: ['pt'],
    rtl: false,
    defaultGreeting: 'Atenção por favor.',
    defaultClosing: 'Obrigado.',
    roomWord: 'Sala',
    doctorWord: 'Doutor',
    digits: ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'],
    digitSeparator: ', ',
    buildBody: (num, room, doc, includeDoc) =>
      includeDoc && doc
        ? `Senha número, ${num}. Por favor dirija-se à ${room}, com ${doc}.`
        : `Senha número, ${num}. Por favor dirija-se à ${room}.`
  }
};

const FEMALE_VOICE_KEYWORDS = [
  'female',
  'woman',
  'girl',
  'zira',
  'samantha',
  'aria',
  'jenny',
  'sonia',
  'libby',
  'hazel',
  'susan',
  'karen',
  'moira',
  'tessa',
  'veena',
  'natasha',
  'ava',
  'allison',
  'victoria',
  'yasmin',
  'amira',
  'gadis',
  'damayanti',
  'salma',
  'zariyah',
  'fatima',
  'hala',
  'layla',
  'mariam',
  'ting-ting',
  'tingting',
  'xiaoxiao',
  'xiaoyi',
  'huihui',
  'yaoyao',
  'meijia',
  'sin-ji',
  'helena',
  'laura',
  'sabina',
  'paulina',
  'elvira',
  'monica',
  'lucia',
  'hortense',
  'julie',
  'denise',
  'amelie',
  'audrey',
  'eloise',
  'hedda',
  'katja',
  'anna',
  'irina',
  'svetlana',
  'dariya',
  'milena',
  'haruka',
  'ayumi',
  'nanami',
  'kyoko',
  'o-ren',
  'heami',
  'sunhi',
  'yuna',
  'swara',
  'kalpana',
  'lekha',
  'pallavi',
  'elsa',
  'isabella',
  'alice',
  'federica',
  'maria',
  'francisca',
  'helio'
];

const MALE_VOICE_KEYWORDS = [
  'male',
  'man',
  'boy',
  'david',
  'mark',
  'george',
  'ryan',
  'guy',
  'daniel',
  'james',
  'richard',
  'alex',
  'fred',
  'oliver',
  'thomas',
  'osman',
  'ardi',
  'hamed',
  'naayf',
  'maged',
  'tarik',
  'omar',
  'shakir',
  'yunxi',
  'kangkang',
  'yunjian',
  'yunyang',
  'zhiwei',
  'pablo',
  'raul',
  'jorge',
  'alvaro',
  'diego',
  'carlos',
  'paul',
  'henri',
  'claude',
  'nicolas',
  'stefan',
  'conrad',
  'karsten',
  'yannick',
  'pavel',
  'dmitry',
  'maxim',
  'yuri',
  'ichiro',
  'keita',
  'otoya',
  'hattori',
  'injoon',
  'madhur',
  'hemant',
  'prabhat',
  'rishi',
  'valluvar',
  'cosimo',
  'luca',
  'diego',
  'antonio',
  'daniel'
];

// Detect gender from a SpeechSynthesisVoice name
const detectVoiceGender = (voice) => {
  if (!voice) return 'neutral';
  const name = String(voice.name || '').toLowerCase();
  // Explicit word checks first so "female" isn't matched by "male"
  if (/\bfemale\b|\bwoman\b/.test(name)) return 'female';
  if (/\bmale\b|\bman\b/.test(name)) return 'male';

  const isFemale = FEMALE_VOICE_KEYWORDS.some((kw) => kw !== 'female' && name.includes(kw));
  const isMale = MALE_VOICE_KEYWORDS.some((kw) => kw !== 'male' && name.includes(kw));

  if (isFemale && !isMale) return 'female';
  if (isMale && !isFemale) return 'male';
  return 'neutral';
};

// Check whether a browser voice matches a selected WORLD_VOICE_LANGUAGES entry
const doesVoiceMatchLanguage = (voice, langCode = 'en') => {
  if (!voice) return false;
  const langConfig = WORLD_VOICE_LANGUAGES[langCode] || WORLD_VOICE_LANGUAGES.en;
  const vLang = String(voice.lang || '').toLowerCase();
  return langConfig.langPrefixes.some(
    (prefix) => vLang === prefix || vLang.startsWith(`${prefix}-`) || vLang.startsWith(`${prefix}_`)
  );
};

// Format ticket number according to selected language & speech style
const formatTicketNumberWorldSpeech = (numStr, langCode = 'en', digitByDigit = true) => {
  const clean = String(numStr || '').trim().toUpperCase();
  if (!clean) return '';
  const langConfig = WORLD_VOICE_LANGUAGES[langCode] || WORLD_VOICE_LANGUAGES.en;

  if (digitByDigit !== false) {
    return clean
      .split('')
      .filter((ch) => ch !== ' ' && ch !== '-')
      .map((ch) => {
        if (ch >= '0' && ch <= '9') {
          return langConfig.digits[Number(ch)];
        }
        return ch;
      })
      .join(langConfig.digitSeparator);
  }

  const match = clean.match(/^([A-Z]+)?(\d+)$/);
  if (match) {
    const prefix = match[1] ? `${match[1].split('').join(langConfig.digitSeparator)}${langConfig.digitSeparator}` : '';
    return `${prefix}${parseInt(match[2], 10)}`;
  }
  return clean;
};

// Translate/normalize "Room 8" / "Bilik 8" into the selected language's room label
const normalizeRoomToWorldSpeech = (roomStr, langCode = 'en') => {
  const langConfig = WORLD_VOICE_LANGUAGES[langCode] || WORLD_VOICE_LANGUAGES.en;
  const clean = String(roomStr || 'Room 1').trim();

  // Extract trailing room number if standard "Room X" / "Bilik X"
  const roomNumMatch = clean.match(/^(?:room|bilik|rm\.?|sala|salle|raum|кабинет|غرفة)\s*(.+)$/i);
  if (roomNumMatch) {
    const roomIdentifier = roomNumMatch[1].trim();
    if (langCode === 'zh') return `${roomIdentifier}号${langConfig.roomWord}`;
    if (langCode === 'ja') return `第${roomIdentifier}${langConfig.roomWord}`;
    if (langCode === 'ko') return `${roomIdentifier}번 ${langConfig.roomWord}`;
    return `${langConfig.roomWord} ${roomIdentifier}`;
  }
  return clean;
};

const normalizeDoctorToWorldSpeech = (doctorStr, langCode = 'en') => {
  const langConfig = WORLD_VOICE_LANGUAGES[langCode] || WORLD_VOICE_LANGUAGES.en;
  let clean = String(doctorStr || '').trim();
  if (!clean) return '';
  clean = clean.replace(/\bdr\.?\b/gi, langConfig.doctorWord);
  return clean;
};

// Build complete spoken script in the chosen world language
const buildWorldAnnouncementText = (number, roomNumber, voiceConfig = {}) => {
  const {
    voiceLanguage = 'en',
    doctorName = '',
    announceDoctorName = false,
    digitByDigitSpeech = true,
    greetingPhrase,
    closingPhrase
  } = voiceConfig;

  const langConfig = WORLD_VOICE_LANGUAGES[voiceLanguage] || WORLD_VOICE_LANGUAGES.en;
  const spokenNumber = formatTicketNumberWorldSpeech(number, voiceLanguage, digitByDigitSpeech);
  const spokenRoom = normalizeRoomToWorldSpeech(roomNumber, voiceLanguage);
  const spokenDoctor = normalizeDoctorToWorldSpeech(doctorName, voiceLanguage);

  const effectiveGreeting =
    greetingPhrase !== undefined ? String(greetingPhrase).trim() : langConfig.defaultGreeting;
  const effectiveClosing =
    closingPhrase !== undefined ? String(closingPhrase).trim() : langConfig.defaultClosing;

  const parts = [];
  if (effectiveGreeting) parts.push(effectiveGreeting);
  parts.push(langConfig.buildBody(spokenNumber, spokenRoom, spokenDoctor, announceDoctorName));
  if (effectiveClosing) parts.push(effectiveClosing);

  return parts.join(' ');
};

// Select the best voice matching Language + Gender (Female / Male / Any)
const selectBestWorldVoice = (
  voices = [],
  langCode = 'en',
  genderPref = 'female',
  preferredVoiceURI = ''
) => {
  if (!voices || voices.length === 0) return null;

  if (preferredVoiceURI) {
    const exact = voices.find((v) => v.voiceURI === preferredVoiceURI);
    if (exact) return exact;
  }

  const langConfig = WORLD_VOICE_LANGUAGES[langCode] || WORLD_VOICE_LANGUAGES.en;
  const matchingLangVoices = voices.filter((v) => doesVoiceMatchLanguage(v, langCode));
  if (matchingLangVoices.length === 0) return null;

  let bestVoice = null;
  let bestScore = -9999;

  matchingLangVoices.forEach((voice) => {
    const vLang = String(voice.lang || '').toLowerCase();
    const vName = String(voice.name || '').toLowerCase();
    const detectedGender = detectVoiceGender(voice);
    let score = 100;

    if (vLang === langConfig.defaultLocale.toLowerCase()) {
      score += 30;
    }

    if (genderPref === 'female') {
      if (detectedGender === 'female') score += 110;
      else if (detectedGender === 'male') score -= 140;
    } else if (genderPref === 'male') {
      if (detectedGender === 'male') score += 110;
      else if (detectedGender === 'female') score -= 140;
    }

    if (vName.includes('natural') || vName.includes('neural') || vName.includes('online')) {
      score += 20;
    }

    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  });

  return bestVoice;
};

const announceQueueVoiceWorld = (number, roomNumber, options = {}) => {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();

    const {
      voiceLanguage = 'en',
      voiceGender = 'female',
      bilingualEnglish = false,
      doctorName = '',
      announceDoctorName = false,
      preferredVoiceURI = '',
      voiceRate = 0.88,
      voicePitch = 1.08,
      voiceVolume = 1.0,
      repeatAnnouncementCount = 1,
      digitByDigitSpeech = true,
      greetingPhrase,
      closingPhrase,
      delayMs = 850,
      voices = []
    } = options;

    const available = voices.length > 0 ? voices : window.speechSynthesis.getVoices();
    const langConfig = WORLD_VOICE_LANGUAGES[voiceLanguage] || WORLD_VOICE_LANGUAGES.en;
    const chosenVoice = selectBestWorldVoice(
      available,
      voiceLanguage,
      voiceGender,
      preferredVoiceURI
    );

    const primaryText = buildWorldAnnouncementText(number, roomNumber, {
      voiceLanguage,
      doctorName,
      announceDoctorName,
      digitByDigitSpeech,
      greetingPhrase,
      closingPhrase
    });

    // When a browser only provides a single gender-neutral voice for a language,
    // shape pitch gently so Male vs Female selection still sounds distinct.
    const detectedGender = chosenVoice ? detectVoiceGender(chosenVoice) : 'neutral';
    let effectivePitch = Number(voicePitch) || 1.0;
    if (detectedGender === 'neutral') {
      if (voiceGender === 'male' && effectivePitch > 0.96) {
        effectivePitch = 0.88;
      } else if (voiceGender === 'female' && effectivePitch < 1.02) {
        effectivePitch = 1.08;
      }
    }

    const repeatTotal = Math.min(3, Math.max(1, Number(repeatAnnouncementCount) || 1));

    setTimeout(() => {
      for (let i = 0; i < repeatTotal; i++) {
        const utterance = new SpeechSynthesisUtterance(primaryText);
        if (chosenVoice) {
          utterance.voice = chosenVoice;
          utterance.lang = chosenVoice.lang || langConfig.defaultLocale;
        } else {
          utterance.lang = langConfig.defaultLocale;
        }
        utterance.rate = Math.min(1.3, Math.max(0.55, Number(voiceRate) || 0.88));
        utterance.pitch = Math.min(1.5, Math.max(0.7, effectivePitch));
        utterance.volume = Math.min(1.0, Math.max(0.1, Number(voiceVolume) || 1.0));
        window.speechSynthesis.speak(utterance);

        // Optional Bilingual English follow-up when primary language is non-English
        if (bilingualEnglish && voiceLanguage !== 'en') {
          const enVoice = selectBestWorldVoice(available, 'en', voiceGender, '');
          const enText = buildWorldAnnouncementText(number, roomNumber, {
            voiceLanguage: 'en',
            doctorName,
            announceDoctorName,
            digitByDigitSpeech,
            greetingPhrase: WORLD_VOICE_LANGUAGES.en.defaultGreeting,
            closingPhrase: WORLD_VOICE_LANGUAGES.en.defaultClosing
          });
          const enUtterance = new SpeechSynthesisUtterance(enText);
          if (enVoice) {
            enUtterance.voice = enVoice;
            enUtterance.lang = enVoice.lang || 'en-US';
          } else {
            enUtterance.lang = 'en-US';
          }
          enUtterance.rate = Math.min(1.3, Math.max(0.55, Number(voiceRate) || 0.88));
          enUtterance.pitch = Math.min(1.5, Math.max(0.7, effectivePitch));
          enUtterance.volume = Math.min(1.0, Math.max(0.1, Number(voiceVolume) || 1.0));
          window.speechSynthesis.speak(enUtterance);
        }
      }
    }, delayMs);
  } catch (e) {
    console.warn('TTS not supported:', e);
  }
};

// ============================================================================
// MAIN APPLICATION COMPONENT: QLINIKCALL SAAS
// ============================================================================
export default function App() {
  const [user, setUser] = useState(null);
  const [isCloudSynced, setIsCloudSynced] = useState(false);

  // Multi-Tenant SaaS Workspaces
  const [workspaceSlug, setWorkspaceSlug] = useState('specialist-clinic-1');
  const [availableWorkspaces, setAvailableWorkspaces] = useState([
    { slug: 'specialist-clinic-1', clinicName: 'Specialist Clinic 1' },
    { slug: 'specialist-clinic-2', clinicName: 'Specialist Clinic 2' },
    { slug: 'pediatric-specialist-clinic', clinicName: 'Pediatric Specialist Clinic' }
  ]);
  const [showWorkspaceModal, setShowWorkspaceModal] = useState(false);
  const [newClinicNameInput, setNewClinicNameInput] = useState('');

  // Main Navigation: 'tv' | 'doctor' | 'patient' | 'settings'
  const [activeTab, setActiveTab] = useState('tv');
  const [isTvFullscreen, setIsTvFullscreen] = useState(false);

  // Patient-Only Locked Screen Mode: null (Staff/Admin) | 'tv' (Waiting Room TV Only) | 'patient' (Patient Phone Only)
  const [publicLockedMode, setPublicLockedMode] = useState(null);
  // Sub-view inside Patient Smartphone Locked Mode: 'check' (My Ticket) | 'tv' (Live TV Display on Phone)
  const [patientMobileSubView, setPatientMobileSubView] = useState('check');

  // Connect Waiting Room TV & Patient Phone Hub + Staff PIN Unlock Modal States
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [showStaffUnlockModal, setShowStaffUnlockModal] = useState(false);
  const [staffPinInput, setStaffPinInput] = useState('');
  const [staffPinError, setStaffPinError] = useState('');
  const [tvAudioReady, setTvAudioReady] = useState(false);

  // Current Clinic Data (loads from localStorage if available for cross-tab persistence)
  const [clinicData, setClinicData] = useState(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_PREFIX + 'specialist-clinic-1');
      if (saved) return JSON.parse(saved);
    } catch (e) {
      // Ignore localStorage error
    }
    return createDefaultClinicData('specialist-clinic-1', 'Specialist Clinic 1');
  });

  // Real-time Clock (ticks every second for TV header & Doctor stopwatch)
  const [currentTime, setCurrentTime] = useState(new Date());

  // Doctor Mobile Console State
  const [selectedRoomId, setSelectedRoomId] = useState('r1');
  const [manualNumberInput, setManualNumberInput] = useState('');
  const [isEditingDoctorOnPhone, setIsEditingDoctorOnPhone] = useState(false);
  const [phoneRoomNumberEdit, setPhoneRoomNumberEdit] = useState('');
  const [phoneDoctorNameEdit, setPhoneDoctorNameEdit] = useState('');

  // Patient Queue Checker State
  const [patientCheckInput, setPatientCheckInput] = useState('1019');

  // Browser/Device TTS Voices List
  const [availableVoices, setAvailableVoices] = useState([]);

  // Live Voice Simulator Sample in Settings
  const [voiceTestSample, setVoiceTestSample] = useState({
    number: '1016',
    roomNumber: 'Room 8',
    doctorName: 'Dr. Siti Nurhaliza'
  });

  // Clinic Settings, Voice Configuration & Real-Time Average Formula State
  const [settingsForm, setSettingsForm] = useState({
    clinicName: 'Specialist Clinic 1',
    subtitle: 'Outpatient & Specialist Department',
    baselineMinutes: 10,
    sampleWindowSize: 10,
    allowQuickTestRecords: true,
    showEmptySlots: true,
    largeElderlyFont: true,
    showWaitTimeOnTv: true,
    showWaitTimeOnPatient: true,
    staffPin: '1234',
    showQrOnTv: true,
    allowPatientSelfTicket: false,
    voiceEnabled: true,
    chimeEnabled: true,
    voiceLanguage: 'en',
    voiceGender: 'female',
    bilingualEnglish: false,
    preferredVoiceURI: '',
    voiceRate: 0.88,
    voicePitch: 1.08,
    voiceVolume: 1.0,
    repeatAnnouncementCount: 1,
    digitByDigitSpeech: true,
    announceDoctorName: false,
    greetingPhrase: 'Attention please.',
    closingPhrase: 'Thank you.'
  });
  const [newRoomForm, setNewRoomForm] = useState({ roomNumber: '', doctorName: '' });
  const [issuedTicketModal, setIssuedTicketModal] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);
  const [confirmResetModal, setConfirmResetModal] = useState(false);

  const lastAnnouncedTimestampRef = useRef(0);
  const broadcastChannelRef = useRef(null);

  const showToast = (msg, type = 'success') => {
    setToastMessage({ msg, type });
    setTimeout(() => {
      setToastMessage((prev) => (prev?.msg === msg ? null : prev));
    }, 3800);
  };

  // Detect URL Parameters on Load (?view=tv or ?view=patient &clinic=... &ticket=...)
  // Automatically locks screen so patients on TV or Smartphone ONLY see patient views!
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const viewMode = (params.get('view') || params.get('mode') || '').toLowerCase();
      const urlClinic = (params.get('clinic') || '').trim();
      const urlTicket = (params.get('ticket') || '').trim();

      if (urlClinic) {
        setWorkspaceSlug(urlClinic);
        const savedLocal = localStorage.getItem(LOCAL_STORAGE_PREFIX + urlClinic);
        if (savedLocal) {
          setClinicData(JSON.parse(savedLocal));
        }
      }

      if (urlTicket) {
        setPatientCheckInput(urlTicket.toUpperCase());
      }

      if (viewMode === 'tv') {
        setPublicLockedMode('tv');
        setActiveTab('tv');
      } else if (viewMode === 'patient' || viewMode === 'mobile') {
        setPublicLockedMode('patient');
        setActiveTab('patient');
        setPatientMobileSubView(params.get('board') === '1' ? 'tv' : 'check');
      }
    } catch (e) {
      console.warn('URL parameter check skipped:', e);
    }
  }, []);

  // Build Shareable URLs for Waiting Room Smart TV & Patient Smartphone QR Code
  const buildDeviceShareUrl = (targetMode = 'patient', optionalTicket = '') => {
    try {
      const base = `${window.location.origin}${window.location.pathname}`;
      const params = new URLSearchParams();
      params.set('view', targetMode);
      params.set('clinic', workspaceSlug);
      if (targetMode === 'patient' && optionalTicket) {
        params.set('ticket', optionalTicket);
      }
      return `${base}?${params.toString()}`;
    } catch (e) {
      return `https://qlinikcall.app/?view=${targetMode}&clinic=${workspaceSlug}`;
    }
  };

  const waitingRoomTvUrl = useMemo(
    () => buildDeviceShareUrl('tv'),
    [workspaceSlug]
  );

  const patientPhoneUrl = useMemo(
    () => buildDeviceShareUrl('patient'),
    [workspaceSlug]
  );

  const handleCopyDeviceUrl = async (url, label) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        showToast(`${label} copied to clipboard!`);
        return;
      }
    } catch (e) {
      // Fallback below
    }
    try {
      const tempInput = document.createElement('textarea');
      tempInput.value = url;
      document.body.appendChild(tempInput);
      tempInput.select();
      document.execCommand('copy');
      document.body.removeChild(tempInput);
      showToast(`${label} copied to clipboard!`);
    } catch (err) {
      showToast(`Link ready: ${url}`, 'info');
    }
  };

  // Launch Locked Patient-Only Mode on Current Screen (TV or Patient Phone)
  const handleLaunchLockedPatientMode = (mode) => {
    setShowConnectModal(false);
    if (mode === 'tv') {
      setPublicLockedMode('tv');
      setActiveTab('tv');
      showToast(
        'Locked in Waiting Room TV Mode (Patients Only). Doctor & Settings tabs are now hidden.'
      );
    } else {
      setPublicLockedMode('patient');
      setActiveTab('patient');
      setPatientMobileSubView('check');
      showToast(
        'Locked in Patient Smartphone View. Doctor & Settings tabs are hidden.'
      );
    }
  };

  // Open Dedicated Waiting Room TV Display in a New Browser Window (ideal for HDMI / Extended Monitor)
  const handleOpenTvInNewWindow = () => {
    try {
      window.open(waitingRoomTvUrl, '_blank', 'noopener,noreferrer');
      showToast('Opened Patient-Only Waiting Room TV Display in a new window.');
    } catch (e) {
      showToast('Please copy the Smart TV URL and paste it in your TV browser.', 'info');
    }
  };

  // Toggle Real Browser Fullscreen for Waiting Room TV
  const handleToggleTvFullscreen = () => {
    const nextState = !isTvFullscreen;
    setIsTvFullscreen(nextState);
    try {
      if (nextState && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else if (!nextState && document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch (e) {
      // Ignore iframe fullscreen restrictions
    }
  };

  // Enable WebAudio / SpeechSynthesis on Smart TV with 1 tap (without exposing Settings!)
  const handleUnlockTvAudio = () => {
    setTvAudioReady(true);
    playHospitalChime(clinicData?.voiceVolume ?? 1.0);
    showToast('TV Audio & Voice Announcements activated for this display.');
  };

  // Staff PIN Verification to Exit Patient-Only Locked Mode
  const handleVerifyStaffPin = (e) => {
    e.preventDefault();
    const expectedPin = String(clinicData?.staffPin || '1234').trim() || '1234';
    if (staffPinInput.trim() === expectedPin) {
      setPublicLockedMode(null);
      setIsTvFullscreen(false);
      setShowStaffUnlockModal(false);
      setStaffPinInput('');
      setStaffPinError('');
      try {
        const cleanUrl = `${window.location.origin}${window.location.pathname}`;
        window.history.replaceState({}, '', cleanUrl);
      } catch (err) {
        // Ignore history error in sandboxed iframe
      }
      showToast('Staff PIN verified. Admin & Doctor navigation restored.');
    } else {
      setStaffPinError('Incorrect Staff PIN. Default clinic PIN is 1234.');
    }
  };

  // 1-Second Real-Time Clock Tick
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Load TTS voices from browser
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;

    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices() || [];
      if (list.length > 0) {
        setAvailableVoices(list);
      }
    };

    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, []);

  // Currently active voice for TV header badge
  const activeSelectedVoice = useMemo(() => {
    return selectBestWorldVoice(
      availableVoices,
      clinicData?.voiceLanguage || 'en',
      clinicData?.voiceGender || 'female',
      clinicData?.preferredVoiceURI || ''
    );
  }, [
    availableVoices,
    clinicData?.voiceLanguage,
    clinicData?.voiceGender,
    clinicData?.preferredVoiceURI
  ]);

  // Voices matching the selected language in Settings
  const matchingLanguageVoices = useMemo(() => {
    const langCode = settingsForm.voiceLanguage || 'en';
    return availableVoices.filter((v) => doesVoiceMatchLanguage(v, langCode));
  }, [availableVoices, settingsForm.voiceLanguage]);

  // Other installed voices on the device (for manual override if desired)
  const otherInstalledVoices = useMemo(() => {
    const langCode = settingsForm.voiceLanguage || 'en';
    return availableVoices.filter((v) => !doesVoiceMatchLanguage(v, langCode));
  }, [availableVoices, settingsForm.voiceLanguage]);

  // Switch announcement language and automatically load native opening/closing phrases
  const handleSelectVoiceLanguage = (newLangCode) => {
    const nextLangObj = WORLD_VOICE_LANGUAGES[newLangCode] || WORLD_VOICE_LANGUAGES.en;
    setSettingsForm((prev) => ({
      ...prev,
      voiceLanguage: newLangCode,
      preferredVoiceURI: '',
      greetingPhrase: nextLangObj.defaultGreeting,
      closingPhrase: nextLangObj.defaultClosing
    }));
  };

  // Switch voice gender (Female / Male / Any) and adjust natural pitch default
  const handleSelectVoiceGender = (newGender) => {
    const defaultPitchForGender =
      newGender === 'male' ? 0.92 : newGender === 'female' ? 1.08 : 1.0;
    setSettingsForm((prev) => ({
      ...prev,
      voiceGender: newGender,
      preferredVoiceURI: '',
      voicePitch: defaultPitchForGender
    }));
  };

  // Stop speech immediately
  const handleStopVoiceNow = () => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  // Test Multilingual Female/Male Voice Announcement (used in Settings simulator)
  const handleTestVoiceAnnouncement = (overrideSettings = null, customSample = null) => {
    const cfg = overrideSettings || settingsForm || clinicData;
    const langCode = cfg?.voiceLanguage || 'en';
    const genderPref = cfg?.voiceGender || 'female';
    const sampleCall =
      customSample ||
      voiceTestSample ||
      clinicData?.activeCalls?.[0] || {
        number: '1016',
        roomNumber: 'Room 8',
        doctorName: 'Dr. Siti Nurhaliza'
      };

    if (cfg?.chimeEnabled !== false) {
      playHospitalChime(cfg?.voiceVolume || 1.0);
    }

    if (cfg?.voiceEnabled !== false) {
      announceQueueVoiceWorld(sampleCall.number, sampleCall.roomNumber, {
        voiceLanguage: langCode,
        voiceGender: genderPref,
        bilingualEnglish: cfg?.bilingualEnglish === true,
        doctorName: sampleCall.doctorName,
        announceDoctorName: cfg?.announceDoctorName === true,
        preferredVoiceURI: cfg?.preferredVoiceURI || '',
        voiceRate: cfg?.voiceRate || 0.88,
        voicePitch: cfg?.voicePitch || 1.0,
        voiceVolume: cfg?.voiceVolume || 1.0,
        repeatAnnouncementCount: cfg?.repeatAnnouncementCount || 1,
        digitByDigitSpeech: cfg?.digitByDigitSpeech !== false,
        greetingPhrase: cfg?.greetingPhrase,
        closingPhrase: cfg?.closingPhrase,
        delayMs: cfg?.chimeEnabled !== false ? 850 : 100,
        voices: availableVoices
      });
    }

    const chosen = selectBestWorldVoice(
      availableVoices,
      langCode,
      genderPref,
      cfg?.preferredVoiceURI || ''
    );
    const langObj = WORLD_VOICE_LANGUAGES[langCode] || WORLD_VOICE_LANGUAGES.en;

    if (cfg?.voiceEnabled === false && cfg?.chimeEnabled === false) {
      showToast('Voice announcement & chime are currently turned off in Settings.', 'info');
      return;
    }

    showToast(
      `Voice Test [${langObj.label} • ${genderPref.toUpperCase()}]: "${buildWorldAnnouncementText(
        sampleCall.number,
        sampleCall.roomNumber,
        {
          voiceLanguage: langCode,
          doctorName: sampleCall.doctorName,
          announceDoctorName: cfg?.announceDoctorName === true,
          digitByDigitSpeech: cfg?.digitByDigitSpeech !== false,
          greetingPhrase: cfg?.greetingPhrase,
          closingPhrase: cfg?.closingPhrase
        }
      )}"${chosen ? ` • Voice: ${chosen.name}` : ` • Locale: ${langObj.defaultLocale}`}`
    );
  };

  // Cross-Tab Browser Sync (BroadcastChannel + localStorage event)
  useEffect(() => {
    let channel = null;
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel('qlinikcall_en_sync_channel');
        broadcastChannelRef.current = channel;
        channel.onmessage = (event) => {
          const payload = event.data;
          if (
            payload?.type === 'CLINIC_UPDATE' &&
            payload?.slug === workspaceSlug &&
            payload?.data
          ) {
            setClinicData(payload.data);
          }
        };
      }
    } catch (e) {
      console.warn('BroadcastChannel not supported:', e);
    }

    const handleStorageEvent = (e) => {
      if (e.key === LOCAL_STORAGE_PREFIX + workspaceSlug && e.newValue) {
        try {
          setClinicData(JSON.parse(e.newValue));
        } catch (err) {
          // Ignore parse error
        }
      }
    };
    window.addEventListener('storage', handleStorageEvent);

    return () => {
      window.removeEventListener('storage', handleStorageEvent);
      if (channel) channel.close();
    };
  }, [workspaceSlug]);

  // Sync Settings form whenever clinicData updates
  useEffect(() => {
    if (!clinicData) return;
    const langCode = clinicData.voiceLanguage || 'en';
    const langObj = WORLD_VOICE_LANGUAGES[langCode] || WORLD_VOICE_LANGUAGES.en;
    setSettingsForm({
      clinicName: clinicData.clinicName || 'Specialist Clinic 1',
      subtitle: clinicData.subtitle || '',
      baselineMinutes: clinicData.baselineMinutes || 10,
      sampleWindowSize: clinicData.sampleWindowSize || 10,
      allowQuickTestRecords: clinicData.allowQuickTestRecords !== false,
      showEmptySlots: clinicData.showEmptySlots !== false,
      largeElderlyFont: clinicData.largeElderlyFont !== false,
      showWaitTimeOnTv: clinicData.showWaitTimeOnTv !== false,
      showWaitTimeOnPatient: clinicData.showWaitTimeOnPatient !== false,
      staffPin: clinicData.staffPin || '1234',
      showQrOnTv: clinicData.showQrOnTv !== false,
      allowPatientSelfTicket: clinicData.allowPatientSelfTicket === true,
      voiceEnabled: clinicData.voiceEnabled !== false,
      chimeEnabled: clinicData.chimeEnabled !== false,
      voiceLanguage: langCode,
      voiceGender: clinicData.voiceGender || 'female',
      bilingualEnglish: clinicData.bilingualEnglish === true,
      preferredVoiceURI: clinicData.preferredVoiceURI || '',
      voiceRate: clinicData.voiceRate || 0.88,
      voicePitch: clinicData.voicePitch || 1.08,
      voiceVolume: clinicData.voiceVolume ?? 1.0,
      repeatAnnouncementCount: clinicData.repeatAnnouncementCount || 1,
      digitByDigitSpeech: clinicData.digitByDigitSpeech !== false,
      announceDoctorName: clinicData.announceDoctorName === true,
      greetingPhrase: clinicData.greetingPhrase ?? langObj.defaultGreeting,
      closingPhrase: clinicData.closingPhrase ?? langObj.defaultClosing
    });
  }, [
    clinicData?.slug,
    clinicData?.clinicName,
    clinicData?.subtitle,
    clinicData?.baselineMinutes,
    clinicData?.sampleWindowSize,
    clinicData?.allowQuickTestRecords,
    clinicData?.showEmptySlots,
    clinicData?.largeElderlyFont,
    clinicData?.showWaitTimeOnTv,
    clinicData?.showWaitTimeOnPatient,
    clinicData?.staffPin,
    clinicData?.showQrOnTv,
    clinicData?.allowPatientSelfTicket,
    clinicData?.voiceEnabled,
    clinicData?.chimeEnabled,
    clinicData?.voiceLanguage,
    clinicData?.voiceGender,
    clinicData?.bilingualEnglish,
    clinicData?.preferredVoiceURI,
    clinicData?.voiceRate,
    clinicData?.voicePitch,
    clinicData?.voiceVolume,
    clinicData?.repeatAnnouncementCount,
    clinicData?.digitByDigitSpeech,
    clinicData?.announceDoctorName,
    clinicData?.greetingPhrase,
    clinicData?.closingPhrase
  ]);

  // Firebase Auth
  useEffect(() => {
    if (!auth) return;
    const initAuth = async () => {
      try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await signInWithCustomToken(auth, __initial_auth_token);
        } else {
          await signInAnonymously(auth);
        }
      } catch (err) {
        console.warn('Anonymous sign-in error:', err);
      }
    };
    initAuth();
    const unsubscribe = onAuthStateChanged(auth, (u) => setUser(u));
    return () => unsubscribe();
  }, []);

  // Subscribe to Real-Time Clinic Data from Firestore (when available)
  useEffect(() => {
    if (!user || !db) return;

    const clinicsColRef = collection(
      db,
      'artifacts',
      appId,
      'public',
      'data',
      'qlinikcall_clinics_en_v3'
    );
    const unsubList = onSnapshot(
      clinicsColRef,
      (snap) => {
        if (!snap.empty) {
          const list = [];
          snap.forEach((d) => {
            const data = d.data();
            if (data?.slug && data?.clinicName) {
              list.push({ slug: data.slug, clinicName: data.clinicName });
            }
          });
          if (list.length > 0) {
            setAvailableWorkspaces((prev) => {
              const map = new Map(prev.map((item) => [item.slug, item]));
              list.forEach((item) => map.set(item.slug, item));
              return Array.from(map.values());
            });
          }
        }
      },
      (err) => console.warn('Clinic list subscription error:', err)
    );

    const clinicDocRef = doc(
      db,
      'artifacts',
      appId,
      'public',
      'data',
      'qlinikcall_clinics_en_v3',
      workspaceSlug
    );

    const unsubDoc = onSnapshot(
      clinicDocRef,
      async (docSnap) => {
        setIsCloudSynced(true);
        if (docSnap.exists()) {
          const remoteData = docSnap.data();
          setClinicData(remoteData);
          try {
            localStorage.setItem(
              LOCAL_STORAGE_PREFIX + workspaceSlug,
              JSON.stringify(remoteData)
            );
          } catch (e) {
            // Ignore
          }
        } else {
          const foundWs = availableWorkspaces.find((w) => w.slug === workspaceSlug);
          const seeded = createDefaultClinicData(
            workspaceSlug,
            foundWs ? foundWs.clinicName : 'Specialist Clinic 1'
          );
          setClinicData(seeded);
          try {
            await setDoc(clinicDocRef, seeded);
          } catch (err) {
            console.warn('Could not save initial clinic seed to cloud:', err);
          }
        }
      },
      (err) => {
        console.warn('Clinic document subscription error:', err);
        setIsCloudSynced(false);
      }
    );

    return () => {
      unsubList();
      unsubDoc();
    };
  }, [user, workspaceSlug]);

  // Hospital Chime & Multilingual Female/Male Voice Announcement when a new call arrives
  useEffect(() => {
    const ann = clinicData?.lastAnnouncement;
    if (!ann || !ann.timestamp) return;

    if (lastAnnouncedTimestampRef.current === 0) {
      lastAnnouncedTimestampRef.current = ann.timestamp;
      return;
    }

    if (ann.timestamp > lastAnnouncedTimestampRef.current) {
      lastAnnouncedTimestampRef.current = ann.timestamp;

      // In Patient Smartphone Locked Mode, only chime/vibrate if it matches the patient's own ticket
      // or if they are watching the Live TV Board tab on their phone!
      if (publicLockedMode === 'patient') {
        const trackedTicket = String(patientCheckInput || '').trim().toUpperCase();
        const calledTicket = String(ann.number || '').trim().toUpperCase();
        const isMyTicket = trackedTicket && trackedTicket === calledTicket;

        if (isMyTicket) {
          playHospitalChime(1.0);
          try {
            if ('vibrate' in navigator) navigator.vibrate([300, 150, 300]);
          } catch (e) {
            // Ignore vibration restriction
          }
          showToast(`IT'S YOUR TURN! Number ${ann.number} — Please proceed to ${ann.roomNumber}.`);
        } else if (patientMobileSubView === 'tv' && clinicData?.chimeEnabled !== false) {
          playHospitalChime(0.6);
        }
        return;
      }

      const isChimeOn = clinicData?.chimeEnabled !== false;
      const isVoiceOn = clinicData?.voiceEnabled !== false;

      if (isChimeOn) {
        playHospitalChime(clinicData?.voiceVolume ?? 1.0);
      }
      if (isVoiceOn) {
        announceQueueVoiceWorld(ann.number, ann.roomNumber, {
          voiceLanguage: clinicData?.voiceLanguage || 'en',
          voiceGender: clinicData?.voiceGender || 'female',
          bilingualEnglish: clinicData?.bilingualEnglish === true,
          doctorName: ann.doctorName || '',
          announceDoctorName: clinicData?.announceDoctorName === true,
          preferredVoiceURI: clinicData?.preferredVoiceURI || '',
          voiceRate: clinicData?.voiceRate || 0.88,
          voicePitch: clinicData?.voicePitch || 1.08,
          voiceVolume: clinicData?.voiceVolume ?? 1.0,
          repeatAnnouncementCount: clinicData?.repeatAnnouncementCount || 1,
          digitByDigitSpeech: clinicData?.digitByDigitSpeech !== false,
          greetingPhrase: clinicData?.greetingPhrase,
          closingPhrase: clinicData?.closingPhrase,
          delayMs: isChimeOn ? 850 : 100,
          voices: availableVoices
        });
      }
    }
  }, [
    clinicData?.lastAnnouncement?.timestamp,
    clinicData?.voiceEnabled,
    clinicData?.chimeEnabled,
    clinicData?.voiceLanguage,
    clinicData?.voiceGender,
    clinicData?.bilingualEnglish,
    clinicData?.announceDoctorName,
    clinicData?.preferredVoiceURI,
    clinicData?.voiceRate,
    clinicData?.voicePitch,
    clinicData?.voiceVolume,
    clinicData?.repeatAnnouncementCount,
    clinicData?.digitByDigitSpeech,
    clinicData?.greetingPhrase,
    clinicData?.closingPhrase,
    availableVoices,
    publicLockedMode,
    patientCheckInput,
    patientMobileSubView
  ]);

  // Keep selectedRoomId valid
  useEffect(() => {
    if (!clinicData?.rooms?.length) return;
    const exists = clinicData.rooms.some((r) => r.id === selectedRoomId);
    if (!exists) {
      setSelectedRoomId(clinicData.rooms[0].id);
    }
  }, [clinicData?.rooms, selectedRoomId]);

  // Persist Clinic State (React State + LocalStorage + BroadcastChannel + Firestore)
  const saveClinicState = async (updater) => {
    const nextState =
      typeof updater === 'function' ? updater(clinicData) : { ...clinicData, ...updater };
    nextState.updatedAt = Date.now();
    setClinicData(nextState);

    try {
      localStorage.setItem(LOCAL_STORAGE_PREFIX + workspaceSlug, JSON.stringify(nextState));
      if (broadcastChannelRef.current) {
        broadcastChannelRef.current.postMessage({
          type: 'CLINIC_UPDATE',
          slug: workspaceSlug,
          data: nextState
        });
      }
    } catch (e) {
      // Ignore
    }

    if (user && db) {
      try {
        const clinicDocRef = doc(
          db,
          'artifacts',
          appId,
          'public',
          'data',
          'qlinikcall_clinics_en_v3',
          workspaceSlug
        );
        await setDoc(clinicDocRef, nextState);
      } catch (e) {
        console.warn('Cloud save error:', e);
      }
    }
  };

  // ============================================================================
  // ACTUAL AVERAGE CALL & CONSULTATION DURATION ENGINE
  // ============================================================================
  const activeRoomsCount = useMemo(() => {
    const rooms = clinicData?.rooms || [];
    const count = rooms.filter((r) => r.active !== false).length;
    return Math.max(1, count);
  }, [clinicData?.rooms]);

  // Filter valid completed consultation records based on sample window & quick-test toggle
  const validCompletedRecords = useMemo(() => {
    const allLogs = clinicData?.completedLogs || [];
    const minValidSeconds = clinicData?.allowQuickTestRecords !== false ? 2 : 60;
    const filtered = allLogs.filter((item) => Number(item.durationSeconds) >= minValidSeconds);
    const windowSize = Number(clinicData?.sampleWindowSize) || 10;
    return filtered.slice(-windowSize);
  }, [clinicData?.completedLogs, clinicData?.allowQuickTestRecords, clinicData?.sampleWindowSize]);

  const hasRealData = validCompletedRecords.length > 0;

  // 1. Actual Average Consultation Duration (avgConsultSeconds = mean of (completedAt - calledAt))
  const avgConsultSeconds = useMemo(() => {
    const fallbackSeconds = (Number(clinicData?.baselineMinutes) || 10) * 60;
    if (!validCompletedRecords.length) return fallbackSeconds;
    const totalSec = validCompletedRecords.reduce(
      (sum, item) => sum + Number(item.durationSeconds || 0),
      0
    );
    return Math.max(2, Math.round(totalSec / validCompletedRecords.length));
  }, [validCompletedRecords, clinicData?.baselineMinutes]);

  // 2. Actual Clinic Call Interval (avgCallIntervalSeconds = mean of (call_i - call_{i-1}))
  const avgCallIntervalSeconds = useMemo(() => {
    const history = clinicData?.callHistory || [];
    const windowSize = Number(clinicData?.sampleWindowSize) || 10;
    const recentCalls = history.slice(-(windowSize + 1));

    if (recentCalls.length >= 2) {
      const intervals = [];
      for (let i = 1; i < recentCalls.length; i++) {
        const diffSec = Math.round(
          (recentCalls[i].calledTimestamp - recentCalls[i - 1].calledTimestamp) / 1000
        );
        if (diffSec >= 1 && diffSec <= 7200) {
          intervals.push(diffSec);
        }
      }
      if (intervals.length > 0) {
        const sum = intervals.reduce((a, b) => a + b, 0);
        return Math.max(2, Math.round(sum / intervals.length));
      }
    }

    return Math.max(2, Math.round(avgConsultSeconds / activeRoomsCount));
  }, [clinicData?.callHistory, clinicData?.sampleWindowSize, avgConsultSeconds, activeRoomsCount]);

  // 3. Dynamic Waiting Time Calculator based on queue position & remaining time in active rooms
  const calculateDynamicWaitSeconds = useMemo(() => {
    return (patientsAheadCount) => {
      const effectiveWaitPerPatientSec = Math.max(2, avgConsultSeconds / activeRoomsCount);
      const nowMs = currentTime.getTime();

      const activeCalls = clinicData?.activeCalls || [];
      const activeRoomList = (clinicData?.rooms || []).filter((r) => r.active !== false);

      const busyRoomIds = new Set(activeCalls.map((c) => c.roomId));
      const freeActiveRooms = activeRoomList.filter((r) => !busyRoomIds.has(r.id)).length;

      if (patientsAheadCount < freeActiveRooms) {
        return Math.min(30, Math.round(effectiveWaitPerPatientSec * 0.5));
      }

      const remainingRoomSeconds = activeCalls
        .map((c) => {
          const elapsedSec = Math.max(0, (nowMs - (c.calledAt || nowMs)) / 1000);
          return Math.max(15, avgConsultSeconds - elapsedSec);
        })
        .sort((a, b) => a - b);

      const effectiveIndexAfterFree = patientsAheadCount - freeActiveRooms;

      if (
        remainingRoomSeconds.length > 0 &&
        effectiveIndexAfterFree < remainingRoomSeconds.length
      ) {
        return Math.round(remainingRoomSeconds[effectiveIndexAfterFree]);
      }

      const baseFirstWave =
        remainingRoomSeconds.length > 0
          ? remainingRoomSeconds[0]
          : effectiveWaitPerPatientSec;

      return Math.round(baseFirstWave + effectiveIndexAfterFree * effectiveWaitPerPatientSec);
    };
  }, [
    avgConsultSeconds,
    activeRoomsCount,
    currentTime,
    clinicData?.activeCalls,
    clinicData?.rooms
  ]);

  // Overall Estimated Waiting Time for a newly arriving patient
  const clinicOverallWaitSeconds = useMemo(() => {
    const waitingCount = clinicData?.waitingQueue?.length || 0;
    if (waitingCount === 0) {
      return Math.round(avgConsultSeconds / activeRoomsCount);
    }
    return calculateDynamicWaitSeconds(Math.max(0, waitingCount - 1));
  }, [
    clinicData?.waitingQueue?.length,
    avgConsultSeconds,
    activeRoomsCount,
    calculateDynamicWaitSeconds
  ]);

  const clinicOverallWaitMinutes = Math.max(1, Math.round(clinicOverallWaitSeconds / 60));

  // Sort currently called numbers by most recent first
  const sortedActiveCalls = useMemo(() => {
    const calls = [...(clinicData?.activeCalls || [])];
    return calls.sort((a, b) => (b.calledAt || 0) - (a.calledAt || 0));
  }, [clinicData?.activeCalls]);

  // Selected Room & Active Patient for Doctor's Phone Console
  const currentDoctorRoom = useMemo(() => {
    return (
      clinicData?.rooms?.find((r) => r.id === selectedRoomId) ||
      clinicData?.rooms?.[0] || {
        id: 'r1',
        roomNumber: 'Room 1',
        doctorName: 'Dr. Ahmad Faiz'
      }
    );
  }, [clinicData?.rooms, selectedRoomId]);

  const currentRoomActiveCall = useMemo(() => {
    return clinicData?.activeCalls?.find((c) => c.roomId === currentDoctorRoom?.id) || null;
  }, [clinicData?.activeCalls, currentDoctorRoom]);

  // Live Consultation Stopwatch (mm:ss) for the selected room
  const currentRoomElapsedSeconds = useMemo(() => {
    if (!currentRoomActiveCall?.calledAt) return 0;
    return Math.max(
      0,
      Math.floor((currentTime.getTime() - currentRoomActiveCall.calledAt) / 1000)
    );
  }, [currentRoomActiveCall?.calledAt, currentTime]);

  // ============================================================================
  // DOCTOR MOBILE PHONE ACTIONS - AUTOMATIC ACTUAL DURATION RECORDING
  // ============================================================================

  // 1. Complete Consultation -> AUTO-CLEAR from TV & RECORD ACTUAL DURATION (completedAt - calledAt)
  const handleCompleteCall = async (callObj) => {
    if (!callObj) return;
    const now = Date.now();
    const actualDurationSeconds = Math.max(
      1,
      Math.round((now - (callObj.calledAt || now)) / 1000)
    );

    const completedEntry = {
      id: 'done_' + now + '_' + callObj.number,
      number: callObj.number,
      roomId: callObj.roomId,
      roomNumber: callObj.roomNumber,
      doctorName: callObj.doctorName,
      issuedAt: callObj.issuedAt || callObj.createdAt || callObj.calledAt || now,
      calledAt: callObj.calledAt || now,
      completedAt: now,
      durationSeconds: actualDurationSeconds
    };

    await saveClinicState((prev) => {
      const remainingCalls = (prev.activeCalls || []).filter((c) => c.id !== callObj.id);
      const updatedLogs = [...(prev.completedLogs || []), completedEntry].slice(-100);
      return {
        ...prev,
        activeCalls: remainingCalls,
        completedLogs: updatedLogs,
        completedTotalToday: (prev.completedTotalToday || 0) + 1
      };
    });

    showToast(
      `Number ${callObj.number} completed & cleared from TV. Actual duration (${formatDurationEN(
        actualDurationSeconds
      )}) added to waiting time average.`
    );
  };

  // 2. Call Next Patient in Waiting Queue
  const handleCallNextInQueue = async () => {
    const waiting = clinicData?.waitingQueue || [];
    if (waiting.length === 0) {
      showToast(
        'Waiting queue is empty. You can still enter a queue number manually below.',
        'info'
      );
      return;
    }

    const nextTicket = waiting[0];
    await triggerCallForRoom(
      nextTicket.number,
      currentDoctorRoom,
      nextTicket.issuedAt || nextTicket.createdAt,
      nextTicket.id
    );
  };

  // 3. Call Specific / Manual Queue Number from Doctor's Phone
  const triggerCallForRoom = async (
    ticketNumber,
    roomObj,
    existingIssuedAt = null,
    waitingIdToRemove = null
  ) => {
    const cleanNumber = String(ticketNumber || '').trim().toUpperCase();
    if (!cleanNumber) return;

    const now = Date.now();
    let autoCompletedPrev = null;

    await saveClinicState((prev) => {
      const prevInRoom = (prev.activeCalls || []).find((c) => c.roomId === roomObj.id);
      let updatedCompletedLogs = [...(prev.completedLogs || [])];
      let updatedCompletedCount = prev.completedTotalToday || 0;

      if (prevInRoom && String(prevInRoom.number).toUpperCase() !== cleanNumber) {
        const prevDurationSec = Math.max(
          1,
          Math.round((now - (prevInRoom.calledAt || now)) / 1000)
        );
        autoCompletedPrev = {
          number: prevInRoom.number,
          durationSeconds: prevDurationSec
        };
        updatedCompletedLogs = [
          ...updatedCompletedLogs,
          {
            id: 'done_' + now + '_' + prevInRoom.number,
            number: prevInRoom.number,
            roomId: prevInRoom.roomId,
            roomNumber: prevInRoom.roomNumber,
            doctorName: prevInRoom.doctorName,
            issuedAt: prevInRoom.issuedAt || prevInRoom.calledAt || now,
            calledAt: prevInRoom.calledAt || now,
            completedAt: now,
            durationSeconds: prevDurationSec
          }
        ].slice(-100);
        updatedCompletedCount += 1;
      }

      let updatedActiveCalls = (prev.activeCalls || []).filter(
        (c) => c.roomId !== roomObj.id && String(c.number).toUpperCase() !== cleanNumber
      );

      const matchedWaiting = (prev.waitingQueue || []).find(
        (w) => w.id === waitingIdToRemove || String(w.number).toUpperCase() === cleanNumber
      );
      const updatedWaiting = (prev.waitingQueue || []).filter(
        (w) => w.id !== waitingIdToRemove && String(w.number).toUpperCase() !== cleanNumber
      );

      const newCall = {
        id: 'call_' + now + '_' + Math.random().toString(36).slice(2, 6),
        number: cleanNumber,
        roomId: roomObj.id,
        roomNumber: roomObj.roomNumber,
        doctorName: roomObj.doctorName,
        issuedAt:
          existingIssuedAt || matchedWaiting?.issuedAt || matchedWaiting?.createdAt || now,
        calledAt: now,
        recallCount: 0
      };

      updatedActiveCalls = [newCall, ...updatedActiveCalls];

      const updatedCallHistory = [
        ...(prev.callHistory || []),
        {
          number: cleanNumber,
          roomNumber: roomObj.roomNumber,
          calledTimestamp: now
        }
      ].slice(-100);

      return {
        ...prev,
        activeCalls: updatedActiveCalls,
        waitingQueue: updatedWaiting,
        completedLogs: updatedCompletedLogs,
        completedTotalToday: updatedCompletedCount,
        callHistory: updatedCallHistory,
        lastAnnouncement: {
          number: cleanNumber,
          roomNumber: roomObj.roomNumber,
          doctorName: roomObj.doctorName,
          timestamp: now
        }
      };
    });

    setManualNumberInput('');
    if (autoCompletedPrev) {
      showToast(
        `Number ${autoCompletedPrev.number} completed (${formatDurationEN(
          autoCompletedPrev.durationSeconds
        )}) & calling Number ${cleanNumber} to ${roomObj.roomNumber}.`
      );
    } else {
      showToast(`Calling Number ${cleanNumber} to ${roomObj.roomNumber}.`);
    }
  };

  // 4. Recall Current Number (repeats chime & voice without resetting consultation start time)
  const handleRecallCurrent = async (callObj) => {
    if (!callObj) return;
    const now = Date.now();

    await saveClinicState((prev) => {
      const updatedCalls = (prev.activeCalls || []).map((c) =>
        c.id === callObj.id
          ? {
              ...c,
              lastRecalledAt: now,
              recallCount: (c.recallCount || 0) + 1,
              roomNumber: currentDoctorRoom.roomNumber,
              doctorName: currentDoctorRoom.doctorName
            }
          : c
      );

      return {
        ...prev,
        activeCalls: updatedCalls,
        lastAnnouncement: {
          number: callObj.number,
          roomNumber: currentDoctorRoom.roomNumber,
          doctorName: currentDoctorRoom.doctorName,
          timestamp: now
        }
      };
    });

    showToast(`Re-announcing voice & chime for Number ${callObj.number}.`);
  };

  // 5. Update Room Number & Treating Doctor's Name directly from Doctor's Phone
  const startEditDoctorOnPhone = () => {
    setPhoneRoomNumberEdit(currentDoctorRoom.roomNumber);
    setPhoneDoctorNameEdit(currentDoctorRoom.doctorName);
    setIsEditingDoctorOnPhone(true);
  };

  const saveDoctorEditFromPhone = async () => {
    const cleanRoom = phoneRoomNumberEdit.trim() || currentDoctorRoom.roomNumber;
    const cleanDoc = phoneDoctorNameEdit.trim() || currentDoctorRoom.doctorName;

    await saveClinicState((prev) => {
      const updatedRooms = (prev.rooms || []).map((r) =>
        r.id === currentDoctorRoom.id ? { ...r, roomNumber: cleanRoom, doctorName: cleanDoc } : r
      );
      const updatedCalls = (prev.activeCalls || []).map((c) =>
        c.roomId === currentDoctorRoom.id
          ? { ...c, roomNumber: cleanRoom, doctorName: cleanDoc }
          : c
      );
      return {
        ...prev,
        rooms: updatedRooms,
        activeCalls: updatedCalls
      };
    });

    setIsEditingDoctorOnPhone(false);
    showToast(`${cleanRoom} (${cleanDoc}) updated successfully.`);
  };

  // ============================================================================
  // COUNTER TICKETS, CLINIC SETTINGS & ACTUAL TIME LOG ACTIONS
  // ============================================================================
  const handleIssueNewTicket = async () => {
    const now = Date.now();
    const ticketNum = String(clinicData?.nextTicketCounter || 1001);
    const aheadCount = clinicData?.waitingQueue?.length || 0;
    const estWaitSec = calculateDynamicWaitSeconds(aheadCount);

    await saveClinicState((prev) => ({
      ...prev,
      nextTicketCounter: (Number(prev.nextTicketCounter) || 1001) + 1,
      waitingQueue: [
        ...(prev.waitingQueue || []),
        { id: 'w_' + now, number: ticketNum, issuedAt: now }
      ]
    }));

    setPatientCheckInput(ticketNum);
    setIssuedTicketModal({
      number: ticketNum,
      clinicName: clinicData.clinicName,
      aheadCount,
      estMinutes: Math.max(1, Math.round(estWaitSec / 60)),
      estClockTime: formatClockTimeEN(now + estWaitSec * 1000)
    });
  };

  // Instant toggle for showing or hiding Average Waiting Time on TV & Patient screens
  const handleToggleWaitTimeVisibility = async (nextShowTv, nextShowPatient) => {
    setSettingsForm((prev) => ({
      ...prev,
      showWaitTimeOnTv: nextShowTv,
      showWaitTimeOnPatient: nextShowPatient
    }));

    await saveClinicState((prev) => ({
      ...prev,
      showWaitTimeOnTv: nextShowTv,
      showWaitTimeOnPatient: nextShowPatient
    }));

    if (!nextShowTv && !nextShowPatient) {
      showToast('Average waiting time is now hidden on TV Display & Patient Portal.');
    } else if (nextShowTv && nextShowPatient) {
      showToast('Average waiting time is now displayed on TV Display & Patient Portal.');
    } else {
      showToast(
        `Waiting time display updated (TV: ${nextShowTv ? 'Shown' : 'Hidden'}, Patient Portal: ${
          nextShowPatient ? 'Shown' : 'Hidden'
        }).`
      );
    }
  };

  const handleSaveClinicProfile = async (e) => {
    if (e) e.preventDefault();
    const cleanName = settingsForm.clinicName.trim() || 'Specialist Clinic 1';
    await saveClinicState((prev) => ({
      ...prev,
      clinicName: cleanName,
      subtitle: settingsForm.subtitle.trim(),
      baselineMinutes: Math.max(1, Number(settingsForm.baselineMinutes) || 10),
      sampleWindowSize: Number(settingsForm.sampleWindowSize) || 10,
      allowQuickTestRecords: settingsForm.allowQuickTestRecords,
      showEmptySlots: settingsForm.showEmptySlots,
      largeElderlyFont: settingsForm.largeElderlyFont,
      showWaitTimeOnTv: settingsForm.showWaitTimeOnTv !== false,
      showWaitTimeOnPatient: settingsForm.showWaitTimeOnPatient !== false,
      staffPin: String(settingsForm.staffPin || '1234').trim() || '1234',
      showQrOnTv: settingsForm.showQrOnTv !== false,
      allowPatientSelfTicket: settingsForm.allowPatientSelfTicket === true,
      voiceEnabled: settingsForm.voiceEnabled !== false,
      chimeEnabled: settingsForm.chimeEnabled !== false,
      voiceLanguage: settingsForm.voiceLanguage || 'en',
      voiceGender: settingsForm.voiceGender || 'female',
      bilingualEnglish: settingsForm.bilingualEnglish === true,
      preferredVoiceURI: settingsForm.preferredVoiceURI || '',
      voiceRate: Number(settingsForm.voiceRate) || 0.88,
      voicePitch: Number(settingsForm.voicePitch) || 1.08,
      voiceVolume: Number(settingsForm.voiceVolume) || 1.0,
      repeatAnnouncementCount: Number(settingsForm.repeatAnnouncementCount) || 1,
      digitByDigitSpeech: settingsForm.digitByDigitSpeech !== false,
      announceDoctorName: settingsForm.announceDoctorName === true,
      greetingPhrase: settingsForm.greetingPhrase,
      closingPhrase: settingsForm.closingPhrase
    }));

    setAvailableWorkspaces((prev) =>
      prev.map((w) => (w.slug === workspaceSlug ? { ...w, clinicName: cleanName } : w))
    );
    const langLabel =
      WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage]?.label || 'Multilingual';
    showToast(
      `Clinic settings & ${langLabel} (${settingsForm.voiceGender}) voice configuration saved!`
    );
  };

  const handleClearCompletedTimeLogs = async () => {
    await saveClinicState((prev) => ({
      ...prev,
      completedLogs: [],
      callHistory: [],
      completedTotalToday: 0
    }));
    showToast(
      'Actual time logs cleared. System is now using the Baseline Estimate until new consultations are completed.'
    );
  };

  const handleUpdateRoomRow = async (roomId, field, value) => {
    await saveClinicState((prev) => {
      const updatedRooms = (prev.rooms || []).map((r) =>
        r.id === roomId ? { ...r, [field]: value } : r
      );
      const targetRoom = updatedRooms.find((r) => r.id === roomId);
      const updatedCalls = (prev.activeCalls || []).map((c) =>
        c.roomId === roomId && targetRoom
          ? { ...c, roomNumber: targetRoom.roomNumber, doctorName: targetRoom.doctorName }
          : c
      );
      return {
        ...prev,
        rooms: updatedRooms,
        activeCalls: updatedCalls
      };
    });
  };

  const handleAddRoom = async (e) => {
    e.preventDefault();
    if (!newRoomForm.roomNumber.trim() || !newRoomForm.doctorName.trim()) {
      showToast('Please enter both Room Number and Treating Doctor Name.', 'info');
      return;
    }
    const newId = 'r_' + Date.now();
    await saveClinicState((prev) => ({
      ...prev,
      rooms: [
        ...(prev.rooms || []),
        {
          id: newId,
          roomNumber: newRoomForm.roomNumber.trim(),
          doctorName: newRoomForm.doctorName.trim(),
          active: true
        }
      ]
    }));
    setNewRoomForm({ roomNumber: '', doctorName: '' });
    showToast('New consultation room & doctor added.');
  };

  const handleDeleteRoom = async (roomId) => {
    if ((clinicData?.rooms?.length || 0) <= 1) {
      showToast('At least 1 room is required.', 'info');
      return;
    }
    await saveClinicState((prev) => ({
      ...prev,
      rooms: (prev.rooms || []).filter((r) => r.id !== roomId),
      activeCalls: (prev.activeCalls || []).filter((c) => c.roomId !== roomId)
    }));
    showToast('Room deleted.');
  };

  const handleLoad8DemoCalls = async () => {
    const demo = createDefaultClinicData('specialist-clinic-1', clinicData.clinicName);
    await saveClinicState({
      ...demo,
      slug: workspaceSlug,
      clinicName: clinicData.clinicName,
      subtitle: clinicData.subtitle
    });
    showToast('8 active calls + 8 actual consultation time records reloaded!');
  };

  const handleResetQueueDay = async () => {
    await saveClinicState((prev) => ({
      ...prev,
      activeCalls: [],
      waitingQueue: [],
      completedLogs: [],
      callHistory: [],
      nextTicketCounter: 1001,
      completedTotalToday: 0,
      lastAnnouncement: null
    }));
    setConfirmResetModal(false);
    showToast('All queue numbers and consultation time logs for today have been reset.');
  };

  const handleCreateOrSwitchWorkspace = async (e) => {
    e.preventDefault();
    const rawName = newClinicNameInput.trim();
    if (!rawName) return;
    const slug = rawName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    if (!slug) return;

    const exists = availableWorkspaces.some((w) => w.slug === slug);
    if (!exists) {
      setAvailableWorkspaces((prev) => [...prev, { slug, clinicName: rawName }]);
    }

    setWorkspaceSlug(slug);
    if (!user || !db) {
      const savedLocal = localStorage.getItem(LOCAL_STORAGE_PREFIX + slug);
      const fresh = savedLocal
        ? JSON.parse(savedLocal)
        : createDefaultClinicData(slug, rawName);
      setClinicData(fresh);
    }
    setNewClinicNameInput('');
    setShowWorkspaceModal(false);
    showToast(`Switched to SaaS Clinic: ${rawName}`);
  };

  const switchWorkspace = (slug) => {
    setWorkspaceSlug(slug);
    if (!user || !db) {
      const ws = availableWorkspaces.find((w) => w.slug === slug);
      const savedLocal = localStorage.getItem(LOCAL_STORAGE_PREFIX + slug);
      const fresh = savedLocal
        ? JSON.parse(savedLocal)
        : createDefaultClinicData(slug, ws?.clinicName || slug);
      setClinicData(fresh);
    }
    setShowWorkspaceModal(false);
  };

  // ============================================================================
  // PATIENT QUEUE STATUS LOOKUP WITH REAL-TIME WAITING ESTIMATE
  // ============================================================================
  const patientTicketLookup = useMemo(() => {
    const queryNum = String(patientCheckInput || '').trim().toUpperCase();
    if (!queryNum) return null;

    // 1. Check if currently being called in any room
    const activeMatch = sortedActiveCalls.find(
      (c) => String(c.number).toUpperCase() === queryNum
    );
    if (activeMatch) {
      return {
        status: 'CALLED',
        call: activeMatch
      };
    }

    // 2. Check if waiting in queue
    const waitIndex = (clinicData?.waitingQueue || []).findIndex(
      (w) => String(w.number).toUpperCase() === queryNum
    );
    if (waitIndex !== -1) {
      const aheadCount = waitIndex;
      const estWaitSeconds = calculateDynamicWaitSeconds(aheadCount);
      const estWaitMinutes = Math.max(1, Math.round(estWaitSeconds / 60));
      const estCallTimeStr = formatClockTimeEN(
        currentTime.getTime() + estWaitSeconds * 1000
      );

      return {
        status: 'WAITING',
        ticket: clinicData.waitingQueue[waitIndex],
        aheadCount,
        position: waitIndex + 1,
        estWaitSeconds,
        estWaitMinutes,
        estCallTimeStr
      };
    }

    // 3. Check if already completed today
    const completedMatch = [...(clinicData?.completedLogs || [])]
      .reverse()
      .find((item) => String(item.number).toUpperCase() === queryNum);
    if (completedMatch) {
      return {
        status: 'COMPLETED',
        record: completedMatch
      };
    }

    return {
      status: 'NOT_FOUND',
      number: queryNum
    };
  }, [
    patientCheckInput,
    sortedActiveCalls,
    clinicData?.waitingQueue,
    clinicData?.completedLogs,
    calculateDynamicWaitSeconds,
    currentTime
  ]);

  // Build at least 8 TV Display Slots (Stable 4x2 Elderly-Friendly Grid)
  const tvDisplaySlots = useMemo(() => {
    const minSlots = Math.max(8, clinicData?.minDisplaySlots || 8);
    const active = [...sortedActiveCalls].sort((a, b) => {
      const tA = Math.max(a.calledAt || 0, a.lastRecalledAt || 0);
      const tB = Math.max(b.calledAt || 0, b.lastRecalledAt || 0);
      return tB - tA;
    });

    if (!clinicData?.showEmptySlots) {
      return active;
    }

    const busyRoomIds = new Set(active.map((c) => c.roomId));
    const idleRooms = (clinicData?.rooms || []).filter((r) => !busyRoomIds.has(r.id));

    const totalSlots = Math.max(minSlots, active.length);
    const slots = [];
    let idleIdx = 0;
    for (let i = 0; i < totalSlots; i++) {
      if (active[i]) {
        slots.push({ type: 'ACTIVE', call: active[i] });
      } else {
        const idleRoom = idleRooms[idleIdx++] || null;
        slots.push({ type: 'IDLE', room: idleRoom, slotNumber: i + 1 });
      }
    }
    return slots;
  }, [sortedActiveCalls, clinicData?.minDisplaySlots, clinicData?.showEmptySlots, clinicData?.rooms]);

  const formattedTimeEN = currentTime.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });

  const formattedDateEN = currentTime.toLocaleDateString('en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });

  const getElapsedLabelEN = (timestamp) => {
    if (!timestamp) return 'Just called';
    const diffSec = Math.max(0, Math.floor((currentTime.getTime() - timestamp) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const mins = Math.floor(diffSec / 60);
    return `${mins} min ago`;
  };

  // Determine which main screen is currently rendered (respecting Patient-Only Locked Modes)
  const isShowingTvBoard =
    publicLockedMode === 'tv' ||
    (publicLockedMode === 'patient' && patientMobileSubView === 'tv') ||
    (!publicLockedMode && activeTab === 'tv');

  const isShowingPatientCheck =
    (publicLockedMode === 'patient' && patientMobileSubView === 'check') ||
    (!publicLockedMode && activeTab === 'patient');

  const isShowingDoctorConsole = !publicLockedMode && activeTab === 'doctor';
  const isShowingAdminSettings = !publicLockedMode && activeTab === 'settings';

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 text-slate-900 font-sans selection:bg-amber-300 selection:text-slate-950">
      {/* TOAST NOTIFICATION */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md bg-slate-900 text-white px-5 py-3.5 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-3">
          <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
          <span className="text-sm font-semibold leading-snug">{toastMessage.msg}</span>
        </div>
      )}

      {/* PATIENT-ONLY SMARTPHONE HEADER (SHOWN ONLY WHEN PATIENT SCANS QR / OPENS PATIENT LINK) */}
      {publicLockedMode === 'patient' && (
        <header className="bg-slate-950 text-white border-b border-slate-800 sticky top-0 z-30 shadow-md">
          <div className="max-w-2xl mx-auto px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-black text-lg">
                  Q
                </div>
                <div>
                  <span className="block text-[10px] font-extrabold uppercase tracking-wider text-emerald-400">
                    Live Patient Mobile View
                  </span>
                  <span className="font-black text-sm sm:text-base text-white">
                    {clinicData.clinicName}
                  </span>
                </div>
              </div>

              <button
                onClick={() => {
                  setStaffPinError('');
                  setStaffPinInput('');
                  setShowStaffUnlockModal(true);
                }}
                className="sm:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-bold text-slate-400 hover:text-white"
                title="Staff PIN Unlock"
              >
                <Lock className="w-3 h-3" /> Staff
              </button>
            </div>

            {/* Patient-Only 2-View Switcher (Check Ticket vs Watch Live TV Display on Phone) */}
            <div className="grid grid-cols-2 gap-1.5 bg-slate-900 p-1 rounded-xl border border-slate-800">
              <button
                onClick={() => setPatientMobileSubView('check')}
                className={`py-2 px-3 rounded-lg text-xs font-black inline-flex items-center justify-center gap-1.5 transition ${
                  patientMobileSubView === 'check'
                    ? 'bg-amber-400 text-slate-950 shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Search className="w-3.5 h-3.5" />
                <span>My Queue Ticket</span>
              </button>
              <button
                onClick={() => setPatientMobileSubView('tv')}
                className={`py-2 px-3 rounded-lg text-xs font-black inline-flex items-center justify-center gap-1.5 transition ${
                  patientMobileSubView === 'tv'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Tv className="w-3.5 h-3.5" />
                <span>Live TV Board ({sortedActiveCalls.length})</span>
              </button>
            </div>
          </div>
        </header>
      )}

      {/* SAAS STAFF / ADMIN TOP NAVIGATION BAR (HIDDEN IN PATIENT-ONLY TV & MOBILE MODES) */}
      {!isTvFullscreen && !publicLockedMode && (
        <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-sm">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
            {/* SaaS Brand & Multi-Clinic Switcher */}
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-950 text-amber-400 flex items-center justify-center font-black text-xl shadow-sm">
                Q
              </div>
              <div>
                <div className="flex items-center flex-wrap gap-1.5">
                  <span className="font-extrabold text-base sm:text-lg tracking-tight text-slate-900">
                    QlinikCall SaaS
                  </span>
                  {clinicData?.showWaitTimeOnTv !== false ||
                  clinicData?.showWaitTimeOnPatient !== false ? (
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        hasRealData
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      <Activity className="w-3 h-3" />
                      {hasRealData
                        ? `Actual Avg: ${formatDurationEN(avgConsultSeconds)}`
                        : `Baseline Est: ${clinicData.baselineMinutes}m`}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                      <EyeOff className="w-3 h-3" />
                      Wait Time Hidden
                    </span>
                  )}
                  <span
                    title={isCloudSynced ? 'Cloud & Tab Synced' : 'Local Tab Sync'}
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                      isCloudSynced
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {isCloudSynced ? (
                      <>
                        <Wifi className="w-3 h-3" /> Live Sync
                      </>
                    ) : (
                      <>
                        <WifiOff className="w-3 h-3" /> Tab Sync
                      </>
                    )}
                  </span>
                </div>

                <button
                  onClick={() => setShowWorkspaceModal(true)}
                  className="text-xs sm:text-sm font-bold text-blue-800 hover:text-blue-950 flex items-center gap-1 mt-0.5"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>{clinicData.clinicName}</span>
                  <span className="text-slate-400 font-normal">• Switch Clinic ▾</span>
                </button>
              </div>
            </div>

            {/* View Switcher + Connect Waiting Room TV & Patient Phone Button */}
            <nav className="flex flex-wrap items-center gap-1.5 w-full lg:w-auto justify-start lg:justify-end">
              <button
                onClick={() => setShowConnectModal(true)}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-black bg-amber-400 hover:bg-amber-500 text-slate-950 shadow-sm transition"
                title="Connect to Waiting Room Smart TV & Patient Smartphones (Patient-Only Mode)"
              >
                <QrCode className="w-4 h-4" />
                <span>Connect TV &amp; Patient Phone</span>
              </button>

              <button
                onClick={() => setActiveTab('tv')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition ${
                  activeTab === 'tv'
                    ? 'bg-slate-950 text-amber-400 shadow-md'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Tv className="w-4 h-4" />
                <span>TV Display ({sortedActiveCalls.length})</span>
              </button>

              <button
                onClick={() => setActiveTab('doctor')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition ${
                  activeTab === 'doctor'
                    ? 'bg-emerald-700 text-white shadow-md'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Smartphone className="w-4 h-4" />
                <span>Doctor&apos;s Phone</span>
              </button>

              <button
                onClick={() => setActiveTab('patient')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition ${
                  activeTab === 'patient'
                    ? 'bg-blue-700 text-white shadow-md'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Search className="w-4 h-4" />
                <span>Patient Queue Check</span>
              </button>

              <button
                onClick={() => setActiveTab('settings')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition ${
                  activeTab === 'settings'
                    ? 'bg-slate-900 text-white shadow-md'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Settings className="w-4 h-4" />
                <span>Settings</span>
              </button>
            </nav>
          </div>
        </header>
      )}

      {/* ========================================================================
          1. WAITING ROOM TV DISPLAY (ELDERLY-FRIENDLY - MINIMUM 8 SLOTS)
             ALSO SUPPORTS LOCKED PATIENT-ONLY TV KIOSK & MOBILE LIVE TV VIEW
         ======================================================================== */}
      {isShowingTvBoard && (
        <main className="flex-1 bg-slate-950 text-white flex flex-col justify-between p-3 sm:p-6 lg:p-7">
          {/* High-Contrast TV Header */}
          <div className="bg-slate-900 border-2 border-slate-800 rounded-3xl p-4 sm:p-6 mb-4 sm:mb-6 shadow-2xl">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
              {/* Clinic Identity */}
              <div>
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/40 text-amber-300 text-xs sm:text-sm font-bold uppercase tracking-wider mb-1">
                  <Stethoscope className="w-4 h-4" />
                  <span>Clinic Queue Calling Display</span>
                </div>
                <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-white uppercase">
                  {clinicData.clinicName}
                </h1>
                {clinicData.subtitle && (
                  <p className="text-slate-300 text-base sm:text-xl font-medium mt-0.5">
                    {clinicData.subtitle}
                  </p>
                )}
              </div>

              {/* Real-Time Waiting Estimate, Clock & Fullscreen Controls */}
              <div className="flex flex-wrap items-stretch gap-3 sm:gap-4">
                {/* Estimated Waiting Time Box (Actual Time Based - Can Be Shown or Hidden in Settings) */}
                {clinicData?.showWaitTimeOnTv !== false && (
                  <div className="bg-slate-950 border-2 border-emerald-500/60 rounded-2xl px-4 py-3 flex items-center gap-3.5">
                    <Clock className="w-9 h-9 text-emerald-400 shrink-0" />
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-300">
                          Estimated Waiting Time
                        </p>
                        <span
                          className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                            hasRealData
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                              : 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                          }`}
                        >
                          {hasRealData
                            ? `Actual Avg (${validCompletedRecords.length} records)`
                            : 'Baseline Est.'}
                        </span>
                      </div>
                      <p className="text-2xl sm:text-3xl font-black text-white mt-0.5">
                        ~{clinicOverallWaitMinutes} Min{' '}
                        <span className="text-sm sm:text-base font-bold text-slate-300">
                          ({activeRoomsCount} Active Rooms)
                        </span>
                      </p>
                      <p className="text-xs text-slate-300 font-medium">
                        Avg consult: {formatDurationEN(avgConsultSeconds)}/patient • Call every ~
                        {formatDurationEN(avgCallIntervalSeconds)}
                      </p>
                    </div>
                  </div>
                )}

                {/* Clock & Voice Status / Fullscreen Box */}
                <div className="bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 text-right flex flex-col justify-center">
                  <div className="text-2xl sm:text-3xl font-black tabular-nums text-amber-400">
                    {formattedTimeEN}
                  </div>
                  <div className="text-xs sm:text-sm text-slate-300 font-medium">
                    {formattedDateEN}
                  </div>

                  {/* In Admin Mode: show Voice details & quick Settings/Lock buttons */}
                  {!publicLockedMode && (
                    <>
                      <div className="text-[11px] text-emerald-300 font-bold mt-1">
                        Voice (
                        {(
                          WORLD_VOICE_LANGUAGES[clinicData?.voiceLanguage || 'en']?.label || 'EN'
                        ).split(' ')[0]}{' '}
                        • {(clinicData?.voiceGender || 'female').toUpperCase()}
                        {clinicData?.bilingualEnglish && clinicData?.voiceLanguage !== 'en'
                          ? ' + EN'
                          : ''}
                        ):{' '}
                        {activeSelectedVoice
                          ? activeSelectedVoice.name.replace(/Microsoft |Google /g, '')
                          : `Auto (${
                              WORLD_VOICE_LANGUAGES[clinicData?.voiceLanguage || 'en']
                                ?.defaultLocale || 'en-US'
                            })`}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2 mt-2">
                        <button
                          onClick={() => handleLaunchLockedPatientMode('tv')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black bg-amber-400 hover:bg-amber-500 text-slate-950 transition"
                          title="Lock this display so only patients can view it (hides Doctor & Settings)"
                        >
                          <Lock className="w-3.5 h-3.5" /> Lock Patient-Only TV
                        </button>

                        <button
                          onClick={() => {
                            setIsTvFullscreen(false);
                            setActiveTab('settings');
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                            clinicData?.voiceEnabled !== false
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30'
                              : 'bg-rose-600/20 text-rose-300 border border-rose-500/40 hover:bg-rose-600/30'
                          }`}
                          title="Configure voice announcements in Settings"
                        >
                          {clinicData?.voiceEnabled !== false ? (
                            <>
                              <Volume2 className="w-4 h-4" /> Voice Active
                            </>
                          ) : (
                            <>
                              <VolumeX className="w-4 h-4" /> Voice Muted
                            </>
                          )}
                        </button>

                        <button
                          onClick={handleToggleTvFullscreen}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 transition"
                        >
                          {isTvFullscreen ? (
                            <>
                              <Minimize2 className="w-4 h-4" /> Exit Fullscreen
                            </>
                          ) : (
                            <>
                              <Maximize2 className="w-4 h-4" /> Fullscreen
                            </>
                          )}
                        </button>
                      </div>
                    </>
                  )}

                  {/* In Locked Waiting Room TV Mode: Safe Smart-TV Sound Enabler & Fullscreen ONLY (NO Settings link!) */}
                  {publicLockedMode === 'tv' && (
                    <div className="flex flex-wrap items-center justify-end gap-2 mt-2">
                      {clinicData?.voiceEnabled !== false && (
                        <button
                          onClick={handleUnlockTvAudio}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                            tvAudioReady
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : 'bg-amber-400 text-slate-950 font-black animate-pulse'
                          }`}
                        >
                          <Volume2 className="w-4 h-4" />
                          <span>{tvAudioReady ? 'TV Sound Ready' : 'Tap Once to Enable TV Sound'}</span>
                        </button>
                      )}

                      <button
                        onClick={handleToggleTvFullscreen}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 transition"
                      >
                        {isTvFullscreen ? (
                          <>
                            <Minimize2 className="w-4 h-4" /> Windowed
                          </>
                        ) : (
                          <>
                            <Maximize2 className="w-4 h-4" /> TV Fullscreen
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 4x2 GRID (AT LEAST 8 SIMULTANEOUS QUEUE NUMBER CARDS - SENIOR-FRIENDLY HIGH CONTRAST) */}
          <div className="flex-1 flex flex-col justify-center">
            {tvDisplaySlots.length === 0 ? (
              <div className="bg-slate-900 border-2 border-dashed border-slate-700 rounded-3xl p-12 text-center my-auto">
                <p className="text-3xl sm:text-4xl font-extrabold text-slate-200">
                  No Queue Numbers Currently Being Called
                </p>
                <p className="text-lg sm:text-xl text-slate-400 mt-2">
                  Please wait momentarily. Your queue number will be displayed clearly once called by the doctor.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5 lg:gap-6">
                {tvDisplaySlots.map((slot, index) => {
                  if (slot.type === 'IDLE') {
                    return (
                      <div
                        key={`idle-slot-${index}`}
                        className="rounded-3xl border-2 border-slate-800 bg-slate-900/80 p-5 sm:p-6 flex flex-col justify-between min-h-[225px] sm:min-h-[260px] text-center"
                      >
                        <div className="flex items-center justify-between">
                          <span className="px-3 py-1 rounded-full bg-slate-800 text-slate-400 text-xs font-extrabold uppercase tracking-wider">
                            NO ACTIVE CALL
                          </span>
                          <span className="text-xs font-bold text-emerald-400">AVAILABLE</span>
                        </div>

                        <div className="my-2">
                          <div className="text-5xl sm:text-6xl font-black text-slate-700 tracking-widest">
                            — — —
                          </div>
                          <p className="text-xs text-slate-400 font-semibold mt-2">
                            Awaiting next patient call
                          </p>
                        </div>

                        {slot.room ? (
                          <div className="space-y-1.5">
                            <div className="w-full py-2 px-4 rounded-2xl bg-slate-800 text-slate-200 font-black text-xl sm:text-2xl uppercase">
                              {slot.room.roomNumber}
                            </div>
                            <p className="text-sm sm:text-base font-bold text-slate-400 truncate">
                              {slot.room.doctorName}
                            </p>
                          </div>
                        ) : (
                          <div className="py-2 px-4 rounded-2xl bg-slate-800/60 text-slate-500 font-bold text-sm uppercase">
                            Display Slot #{slot.slotNumber}
                          </div>
                        )}
                      </div>
                    );
                  }

                  const callItem = slot.call;
                  const isLatestCalled = index === 0;

                  return (
                    <div
                      key={callItem.id}
                      className={`rounded-3xl p-5 sm:p-6 flex flex-col justify-between min-h-[225px] sm:min-h-[260px] transition-all shadow-2xl ${
                        isLatestCalled
                          ? 'bg-amber-400 text-slate-950 ring-8 ring-amber-400/35 border-4 border-white'
                          : 'bg-white text-slate-950 border-4 border-slate-200'
                      }`}
                    >
                      {/* Call Status & Elapsed Time */}
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`px-3 py-1 rounded-full text-xs sm:text-sm font-black uppercase tracking-wider ${
                            isLatestCalled
                              ? 'bg-slate-950 text-amber-300 animate-pulse'
                              : 'bg-blue-100 text-blue-950'
                          }`}
                        >
                          {isLatestCalled
                            ? callItem.recallCount > 0
                              ? '🔔 RECALLING'
                              : '📢 NOW CALLING'
                            : 'IN CONSULTATION'}
                        </span>
                        <span
                          className={`text-xs sm:text-sm font-extrabold tabular-nums ${
                            isLatestCalled ? 'text-slate-900' : 'text-slate-500'
                          }`}
                        >
                          {getElapsedLabelEN(callItem.calledAt)}
                        </span>
                      </div>

                      {/* EXTRA-LARGE ELDERLY-FRIENDLY QUEUE NUMBER */}
                      <div className="my-2 text-center">
                        <div
                          className={`font-black tabular-nums tracking-tight leading-none ${
                            clinicData.largeElderlyFont
                              ? 'text-6xl sm:text-7xl xl:text-[5.25rem]'
                              : 'text-5xl sm:text-6xl'
                          } text-slate-950`}
                        >
                          {callItem.number}
                        </div>
                      </div>

                      {/* ROOM NUMBER BADGE & TREATING DOCTOR'S NAME */}
                      <div className="space-y-2">
                        <div
                          className={`w-full py-2.5 px-4 rounded-2xl text-center font-black text-2xl sm:text-3xl uppercase tracking-wide shadow-sm ${
                            isLatestCalled
                              ? 'bg-slate-950 text-amber-300'
                              : 'bg-emerald-700 text-white'
                          }`}
                        >
                          {callItem.roomNumber}
                        </div>
                        <div className="flex items-center justify-center gap-1.5 pt-0.5 text-center">
                          <Stethoscope
                            className={`w-5 h-5 shrink-0 ${
                              isLatestCalled ? 'text-slate-950' : 'text-blue-800'
                            }`}
                          />
                          <span className="text-base sm:text-xl font-extrabold text-slate-900 truncate">
                            {callItem.doctorName}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bottom Ticker: Upcoming Waiting Queue + Scannable QR Code for Patient Phones */}
          <div className="mt-5 bg-slate-900 border border-slate-800 rounded-2xl px-4 sm:px-6 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <span className="text-sm sm:text-base font-extrabold uppercase tracking-wider text-amber-400">
                  Waiting Queue ({clinicData?.waitingQueue?.length || 0}):
                </span>
                {(clinicData?.waitingQueue || []).length === 0 ? (
                  <span className="text-sm sm:text-base text-slate-400 font-medium">
                    No patients currently waiting in queue
                  </span>
                ) : (
                  (clinicData?.waitingQueue || []).slice(0, 8).map((w) => (
                    <span
                      key={w.id}
                      className="px-3.5 py-1 rounded-xl bg-slate-950 border border-slate-700 text-white font-black text-lg sm:text-xl tabular-nums"
                    >
                      {w.number}
                    </span>
                  ))
                )}
              </div>

              <div className="text-xs sm:text-sm text-slate-400 font-semibold">
                {clinicData?.showWaitTimeOnTv !== false
                  ? 'Completed numbers clear automatically & update real-time waiting estimates.'
                  : 'Completed numbers clear automatically from the TV display.'}
              </div>
            </div>

            {/* Scannable QR Code on TV so patients can view live queue on their own phone + Discreet Staff Unlock */}
            <div className="flex items-center justify-between lg:justify-end gap-4">
              {clinicData?.showQrOnTv !== false && publicLockedMode !== 'patient' && (
                <div className="bg-slate-950 border border-slate-700 rounded-2xl p-2.5 pr-4 flex items-center gap-3">
                  <QrCodeSvg value={patientPhoneUrl} size={64} className="p-1 shrink-0" />
                  <div className="text-left">
                    <span className="inline-block text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-400 text-slate-950">
                      Scan With Phone
                    </span>
                    <p className="text-xs sm:text-sm font-extrabold text-white mt-1">
                      Track Queue Live on Your Phone
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Scan QR camera to check your turn anywhere
                    </p>
                  </div>
                </div>
              )}

              {publicLockedMode && (
                <button
                  onClick={() => {
                    setStaffPinError('');
                    setStaffPinInput('');
                    setShowStaffUnlockModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-500 hover:text-slate-300 text-xs font-bold transition shrink-0"
                  title="Clinic Staff PIN Unlock"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Staff Lock</span>
                </button>
              )}
            </div>
          </div>
        </main>
      )}

      {/* ========================================================================
          2. DOCTOR'S PHONE (MOBILE CALL REMOTE + LIVE MM:SS STOPWATCH)
         ======================================================================== */}
      {isShowingDoctorConsole && (
        <main className="flex-1 max-w-md w-full mx-auto p-4 sm:py-6 space-y-4">
          {/* Doctor Phone Header */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-700">
                  Doctor&apos;s Mobile Call Console
                </span>
                <h2 className="text-xl font-black text-slate-900">{clinicData.clinicName}</h2>
              </div>
              <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                Waiting: {clinicData?.waitingQueue?.length || 0}
              </span>
            </div>

            {/* Consultation Room Selector */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Select Consultation Room
              </label>
              <select
                value={currentDoctorRoom.id}
                onChange={(e) => {
                  setSelectedRoomId(e.target.value);
                  setIsEditingDoctorOnPhone(false);
                }}
                className="w-full rounded-2xl border-2 border-slate-300 bg-slate-50 px-4 py-3 text-base font-extrabold text-slate-900 focus:outline-none focus:border-emerald-600"
              >
                {(clinicData?.rooms || []).map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.roomNumber} — {room.doctorName}
                  </option>
                ))}
              </select>
            </div>

            {/* Quick Edit Room Number & Treating Doctor's Name Directly From Phone */}
            {!isEditingDoctorOnPhone ? (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-500">Room &amp; Treating Doctor:</p>
                  <p className="text-base font-extrabold text-slate-900">
                    {currentDoctorRoom.roomNumber} • {currentDoctorRoom.doctorName}
                  </p>
                </div>
                <button
                  onClick={startEditDoctorOnPhone}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 shrink-0"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Edit
                </button>
              </div>
            ) : (
              <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 space-y-3">
                <p className="text-xs font-extrabold uppercase text-blue-900">
                  Edit Room Number &amp; Treating Doctor
                </p>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Room Number
                  </label>
                  <input
                    type="text"
                    value={phoneRoomNumberEdit}
                    onChange={(e) => setPhoneRoomNumberEdit(e.target.value)}
                    placeholder="e.g., Room 1"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Treating Doctor&apos;s Name
                  </label>
                  <input
                    type="text"
                    value={phoneDoctorNameEdit}
                    onChange={(e) => setPhoneDoctorNameEdit(e.target.value)}
                    placeholder="e.g., Dr. Ahmad Faiz"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={saveDoctorEditFromPhone}
                    className="flex-1 py-2.5 rounded-xl bg-blue-900 text-white text-xs font-bold hover:bg-blue-950"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => setIsEditingDoctorOnPhone(false)}
                    className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* CURRENT PATIENT CARD + LIVE CONSULTATION STOPWATCH (MM:SS) */}
          <div className="bg-white rounded-3xl border-2 border-slate-200 p-5 shadow-md space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                Active Patient in {currentDoctorRoom.roomNumber}
              </span>
              {currentRoomActiveCall && (
                <span className="inline-flex items-center gap-1.5 text-xs font-black text-emerald-800 bg-emerald-100 border border-emerald-300 px-3 py-1 rounded-full tabular-nums">
                  <Timer className="w-3.5 h-3.5 animate-pulse" />
                  Consult Time: {formatStopwatch(currentRoomElapsedSeconds)}
                </span>
              )}
            </div>

            {currentRoomActiveCall ? (
              <>
                <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl py-5 px-4 text-center space-y-1">
                  <p className="text-xs font-bold uppercase tracking-widest text-amber-900">
                    Currently Displayed on TV
                  </p>
                  <div className="text-6xl font-black tabular-nums text-slate-950">
                    {currentRoomActiveCall.number}
                  </div>
                  <p className="text-sm font-bold text-slate-700">
                    {currentRoomActiveCall.roomNumber} • {currentRoomActiveCall.doctorName}
                  </p>
                  <p className="text-xs font-semibold text-slate-500">
                    Called at {formatClockTimeEN(currentRoomActiveCall.calledAt)} (
                    {formatStopwatch(currentRoomElapsedSeconds)})
                  </p>
                </div>

                {/* Primary Doctor Action Buttons */}
                <div className="grid grid-cols-1 gap-3">
                  <button
                    onClick={() => handleRecallCurrent(currentRoomActiveCall)}
                    className="w-full py-3.5 px-5 rounded-2xl bg-amber-400 hover:bg-amber-500 active:scale-[0.99] text-slate-950 font-black text-sm sm:text-base flex items-center justify-center gap-2.5 shadow-sm transition"
                  >
                    <Bell className="w-5 h-5" />
                    <span>RECALL PATIENT (REPEAT VOICE &amp; CHIME)</span>
                  </button>

                  <button
                    onClick={() => handleCompleteCall(currentRoomActiveCall)}
                    className="w-full py-4 px-5 rounded-2xl bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white font-black text-base sm:text-lg flex items-center justify-center gap-2.5 shadow-md transition"
                  >
                    <CheckCircle2 className="w-6 h-6" />
                    <span>COMPLETE (AUTO-CLEAR NUMBER)</span>
                  </button>
                </div>
                <p className="text-xs text-center text-slate-500 font-medium">
                  Tapping <strong>COMPLETE</strong> immediately clears number{' '}
                  <strong>{currentRoomActiveCall.number}</strong> from the TV &amp; logs{' '}
                  <strong>{formatDurationEN(currentRoomElapsedSeconds)}</strong> into the clinic&apos;s real-time average.
                </p>
              </>
            ) : (
              <div className="bg-slate-50 border-2 border-dashed border-slate-200 rounded-2xl py-8 px-4 text-center space-y-1">
                <p className="text-lg font-extrabold text-slate-700">
                  Room Ready ({currentDoctorRoom.roomNumber})
                </p>
                <p className="text-xs text-slate-500">
                  No active number displayed on TV for this room. Call the next patient below.
                </p>
              </div>
            )}
          </div>

          {/* CALL NEXT NUMBER OR MANUAL QUEUE NUMBER */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
            <button
              onClick={handleCallNextInQueue}
              className="w-full py-4 px-5 rounded-2xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white font-black text-base sm:text-lg flex items-center justify-center gap-3 shadow-lg transition"
            >
              <Megaphone className="w-6 h-6" />
              <span>
                CALL NEXT PATIENT
                {clinicData?.waitingQueue?.[0]
                  ? ` (#${clinicData.waitingQueue[0].number})`
                  : ''}
              </span>
            </button>

            {/* Manual Number Input */}
            <div className="pt-3 border-t border-slate-100">
              <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2">
                Or Call a Specific Queue Number Manually
              </label>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (manualNumberInput.trim()) {
                    triggerCallForRoom(manualNumberInput, currentDoctorRoom);
                  }
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={manualNumberInput}
                  onChange={(e) => setManualNumberInput(e.target.value)}
                  placeholder="e.g., 1020"
                  className="flex-1 rounded-2xl border-2 border-slate-300 px-4 py-3 text-lg font-black uppercase text-slate-900 focus:outline-none focus:border-blue-700"
                />
                <button
                  type="submit"
                  className="px-5 py-3 rounded-2xl bg-slate-900 hover:bg-slate-950 text-amber-400 font-black text-sm shrink-0 shadow-sm"
                >
                  Call
                </button>
              </form>
            </div>

            {/* Quick-Tap Waiting Queue */}
            {(clinicData?.waitingQueue || []).length > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Waiting Queue (Tap Number to Call)
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {(clinicData?.waitingQueue || []).slice(0, 8).map((w) => (
                    <button
                      key={w.id}
                      onClick={() =>
                        triggerCallForRoom(w.number, currentDoctorRoom, w.issuedAt, w.id)
                      }
                      className="py-2 px-2 rounded-xl border-2 border-slate-200 hover:border-emerald-600 hover:bg-emerald-50 font-black text-base tabular-nums text-slate-900 transition"
                    >
                      {w.number}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Live Clinic Stats Footer on Doctor's Phone */}
          <div className="bg-slate-900 text-white rounded-2xl p-4 flex items-center justify-between text-xs">
            <div>
              <p className="text-slate-400 font-semibold">Actual Avg Consultation</p>
              <p className="text-base font-black text-amber-400 mt-0.5">
                {formatDurationEN(avgConsultSeconds)} / patient
              </p>
            </div>
            <div className="text-right">
              <p className="text-slate-400 font-semibold">Completed Today</p>
              <p className="text-base font-black text-emerald-400 mt-0.5">
                {clinicData?.completedTotalToday || 0} patients
              </p>
            </div>
          </div>
        </main>
      )}

      {/* ========================================================================
          3. PATIENT QUEUE CHECK (LIVE QUEUE STATUS & TRANSPARENT WAIT ESTIMATE)
         ======================================================================== */}
      {isShowingPatientCheck && (
        <main className="flex-1 max-w-2xl w-full mx-auto p-4 sm:py-8 space-y-6">
          {/* Patient Portal Header */}
          <div className="bg-slate-950 text-white rounded-3xl p-6 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="inline-block px-3 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider">
                Live Patient Queue Portal
              </span>
              {clinicData?.showWaitTimeOnPatient !== false && (
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                    hasRealData
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" />
                  {hasRealData
                    ? `Real-Time Avg (${validCompletedRecords.length} completed today)`
                    : 'Baseline Estimate (No completed records yet)'}
                </span>
              )}
            </div>

            <h1 className="text-3xl sm:text-4xl font-black uppercase tracking-tight">
              {clinicData.clinicName}
            </h1>
            {clinicData.subtitle && (
              <p className="text-slate-300 text-base font-medium mt-0.5">{clinicData.subtitle}</p>
            )}

            {/* Current Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-5">
              <div className="bg-amber-400 text-slate-950 rounded-2xl p-4">
                <p className="text-xs font-black uppercase tracking-wider">
                  Latest Number Called
                </p>
                {sortedActiveCalls[0] ? (
                  <>
                    <div className="text-5xl font-black tabular-nums my-1">
                      {sortedActiveCalls[0].number}
                    </div>
                    <p className="text-base font-extrabold">
                      {sortedActiveCalls[0].roomNumber} • {sortedActiveCalls[0].doctorName}
                    </p>
                  </>
                ) : (
                  <p className="text-2xl font-black mt-2">No Active Calls</p>
                )}
              </div>

              {clinicData?.showWaitTimeOnPatient !== false ? (
                <div className="bg-slate-900 border border-slate-800 text-white rounded-2xl p-4 flex flex-col justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    Clinic Actual Call Pace
                  </p>
                  <div className="text-3xl font-black my-1">
                    ~1 patient / {formatDurationEN(avgCallIntervalSeconds)}
                  </div>
                  <p className="text-xs text-slate-300 font-medium">
                    Avg consultation: {formatDurationEN(avgConsultSeconds)} ({activeRoomsCount}{' '}
                    active rooms)
                  </p>
                </div>
              ) : (
                <div className="bg-slate-900 border border-slate-800 text-white rounded-2xl p-4 flex flex-col justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    Clinic Queue Status
                  </p>
                  <div className="text-3xl font-black my-1">
                    {clinicData?.waitingQueue?.length || 0} Waiting
                  </div>
                  <p className="text-xs text-slate-300 font-medium">
                    {activeRoomsCount} active consultation rooms in service
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* CHECK YOUR QUEUE NUMBER BOX */}
          <div className="bg-white rounded-3xl border-2 border-slate-200 p-6 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="block text-xl font-black text-slate-900">
                  Check Your Queue Number
                </label>
                <p className="text-sm text-slate-600">
                  Enter your ticket number below or tap one of the waiting tickets.
                </p>
              </div>

              {(!publicLockedMode || clinicData?.allowPatientSelfTicket === true) && (
                <button
                  onClick={handleIssueNewTicket}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-blue-950 hover:bg-slate-900 text-amber-400 text-xs sm:text-sm font-black shadow-sm transition"
                >
                  <Ticket className="w-4 h-4" />
                  <span>Take New Ticket (#{clinicData.nextTicketCounter})</span>
                </button>
              )}
            </div>

            {/* Quick-Select Waiting Ticket Chips */}
            {(clinicData?.waitingQueue || []).length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-slate-500 mr-1">Waiting Tickets:</span>
                {(clinicData?.waitingQueue || []).slice(0, 8).map((w) => (
                  <button
                    key={w.id}
                    onClick={() => setPatientCheckInput(w.number)}
                    className={`px-3 py-1 rounded-xl text-xs font-black tabular-nums border transition ${
                      String(patientCheckInput).trim().toUpperCase() === w.number
                        ? 'bg-blue-900 text-white border-blue-900'
                        : 'bg-slate-100 text-slate-800 border-slate-200 hover:bg-slate-200'
                    }`}
                  >
                    {w.number}
                  </button>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={patientCheckInput}
                onChange={(e) => setPatientCheckInput(e.target.value)}
                placeholder="e.g., 1019"
                className="flex-1 rounded-2xl border-2 border-slate-300 px-4 py-3.5 text-2xl sm:text-3xl font-black uppercase tabular-nums text-slate-950 focus:outline-none focus:border-blue-800"
              />
              {patientCheckInput && (
                <button
                  onClick={() => setPatientCheckInput('')}
                  className="px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm"
                >
                  Clear
                </button>
              )}
            </div>

            {/* PATIENT LOOKUP RESULT */}
            {patientTicketLookup && (
              <div className="space-y-4">
                {patientTicketLookup.status === 'CALLED' && (
                  <div className="bg-emerald-600 text-white rounded-3xl p-6 shadow-lg space-y-2 border-4 border-emerald-300">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white text-emerald-900 text-xs font-black uppercase">
                      <Megaphone className="w-4 h-4" /> It&apos;s Your Turn Now!
                    </div>
                    <div className="text-5xl font-black tabular-nums">
                      Number {patientTicketLookup.call.number}
                    </div>
                    <p className="text-2xl sm:text-3xl font-black text-amber-300">
                      Please Proceed to {patientTicketLookup.call.roomNumber}
                    </p>
                    <p className="text-lg font-bold">
                      Treating Doctor: {patientTicketLookup.call.doctorName}
                    </p>
                  </div>
                )}

                {patientTicketLookup.status === 'WAITING' && (
                  <div className="bg-blue-50 border-2 border-blue-300 rounded-3xl p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="px-3 py-1 rounded-full bg-blue-900 text-white text-xs font-black uppercase">
                        Status: Waiting in Queue
                      </span>
                      {clinicData?.showWaitTimeOnPatient !== false && (
                        <span className="text-sm font-extrabold text-blue-950">
                          Expected call time around {patientTicketLookup.estCallTimeStr}
                        </span>
                      )}
                    </div>

                    <div
                      className={`grid grid-cols-1 ${
                        clinicData?.showWaitTimeOnPatient !== false ? 'sm:grid-cols-2' : ''
                      } gap-3`}
                    >
                      <div className="bg-white rounded-2xl p-4 border border-blue-200">
                        <p className="text-xs font-bold uppercase text-slate-500">
                          Patients Ahead of You
                        </p>
                        <p className="text-3xl font-black text-slate-900 mt-1">
                          {patientTicketLookup.aheadCount === 0
                            ? 'You Are Next!'
                            : `${patientTicketLookup.aheadCount} Patients`}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Waiting queue position: #{patientTicketLookup.position}
                        </p>
                      </div>

                      {clinicData?.showWaitTimeOnPatient !== false && (
                        <div className="bg-white rounded-2xl p-4 border border-emerald-300">
                          <p className="text-xs font-bold uppercase text-emerald-800">
                            Estimated Waiting Time
                          </p>
                          <p className="text-3xl font-black text-emerald-700 mt-1">
                            {patientTicketLookup.estWaitSeconds < 60
                              ? '< 1 Min'
                              : `~${patientTicketLookup.estWaitMinutes} Min`}
                          </p>
                          <p className="text-xs text-slate-500 mt-1">
                            (~{formatDurationEN(patientTicketLookup.estWaitSeconds)} remaining)
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Transparent Real-Time Calculation Breakdown */}
                    {clinicData?.showWaitTimeOnPatient !== false && (
                      <div className="bg-white/90 border border-blue-200 rounded-2xl p-4 space-y-2 text-xs sm:text-sm">
                        <div className="flex items-center gap-1.5 font-extrabold text-slate-800">
                          <BarChart3 className="w-4 h-4 text-blue-800" />
                          <span>How Your Waiting Time Is Calculated (Live Clinic Data):</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                          <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                            <p className="text-[11px] text-slate-500 font-semibold">
                              Actual Avg Consultation
                            </p>
                            <p className="font-black text-slate-900">
                              {formatDurationEN(avgConsultSeconds)} / patient
                            </p>
                          </div>
                          <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                            <p className="text-[11px] text-slate-500 font-semibold">
                              Active Consultation Rooms
                            </p>
                            <p className="font-black text-slate-900">
                              {activeRoomsCount} rooms concurrently
                            </p>
                          </div>
                          <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                            <p className="text-[11px] text-slate-500 font-semibold">
                              Actual Clinic Call Pace
                            </p>
                            <p className="font-black text-emerald-700">
                              ~1 patient / {formatDurationEN(avgCallIntervalSeconds)}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {patientTicketLookup.status === 'COMPLETED' && (
                  <div className="bg-slate-100 border-2 border-slate-300 rounded-2xl p-5 text-slate-800 space-y-1">
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-slate-800 text-white text-xs font-bold uppercase">
                      Consultation Completed
                    </span>
                    <p className="font-black text-lg text-slate-900 pt-1">
                      Number {patientTicketLookup.record.number} has completed consultation in{' '}
                      {patientTicketLookup.record.roomNumber}.
                    </p>
                    <p className="text-xs sm:text-sm text-slate-600">
                      Doctor: {patientTicketLookup.record.doctorName} • Completed at{' '}
                      {formatClockTimeEN(patientTicketLookup.record.completedAt)} (Actual duration:{' '}
                      {formatDurationEN(patientTicketLookup.record.durationSeconds)}).
                    </p>
                  </div>
                )}

                {patientTicketLookup.status === 'NOT_FOUND' && (
                  <div className="bg-slate-100 border border-slate-300 rounded-2xl p-5 text-slate-700">
                    <p className="font-extrabold text-base text-slate-900">
                      Queue number &ldquo;{patientTicketLookup.number}&rdquo; was not found in today&apos;s active list.
                    </p>
                    <p className="text-sm mt-1">
                      Please double-check your ticket number or click Take New Ticket to simulate a new arrival.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* LIST OF ALL CURRENTLY CALLED NUMBERS */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
            <h2 className="text-lg sm:text-xl font-black text-slate-900">
              Currently Being Called / In Consultation ({sortedActiveCalls.length} Rooms)
            </h2>

            {sortedActiveCalls.length === 0 ? (
              <p className="text-base text-slate-500 py-4">
                No queue numbers are currently being called.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {sortedActiveCalls.map((call, idx) => (
                  <div
                    key={call.id}
                    className={`rounded-2xl p-4 border-2 flex items-center justify-between gap-3 ${
                      idx === 0
                        ? 'bg-amber-50 border-amber-400'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div>
                      <div className="text-3xl font-black tabular-nums text-slate-950">
                        {call.number}
                      </div>
                      <div className="text-sm font-bold text-slate-600">{call.doctorName}</div>
                    </div>
                    <div className="px-3.5 py-2 rounded-xl bg-emerald-700 text-white font-black text-base uppercase">
                      {call.roomNumber}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {publicLockedMode === 'patient' && (
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-400">
                <span>Live Patient Portal • Auto-updates in real time</span>
                <button
                  onClick={() => {
                    setStaffPinError('');
                    setStaffPinInput('');
                    setShowStaffUnlockModal(true);
                  }}
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-700 font-semibold"
                >
                  <Lock className="w-3 h-3" /> Staff PIN
                </button>
              </div>
            )}
          </div>
        </main>
      )}

      {/* ========================================================================
          4. CLINIC SETTINGS, VOICE CONTROLS, PATIENT LOCK & ACTUAL TIME LOGS
         ======================================================================== */}
      {isShowingAdminSettings && (
        <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:py-8 space-y-6">
          {/* SECTION A: OPERATIONS SUMMARY & TICKET DISPENSER */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <div className="flex items-center flex-wrap gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-blue-800">
                  SaaS Administration &amp; Real-Time Analytics
                </span>
                <span
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                    hasRealData
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {hasRealData
                    ? `Actual Time Engine Active (${validCompletedRecords.length} samples)`
                    : 'Baseline Estimate Mode'}
                </span>
              </div>
              <h2 className="text-2xl font-black text-slate-900 mt-0.5">
                {clinicData.clinicName}
              </h2>
              <p className="text-sm text-slate-600">
                Actual Avg Consultation: <strong>{formatDurationEN(avgConsultSeconds)}</strong> •
                Avg Call Interval: <strong>{formatDurationEN(avgCallIntervalSeconds)}</strong> •
                Waiting: <strong>{clinicData?.waitingQueue?.length || 0}</strong>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={() => setShowConnectModal(true)}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs sm:text-sm shadow-sm transition"
              >
                <QrCode className="w-4 h-4" />
                <span>TV &amp; Patient QR Links</span>
              </button>

              <button
                onClick={handleIssueNewTicket}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-blue-950 hover:bg-slate-900 text-amber-400 font-black text-sm shadow-md transition"
              >
                <Ticket className="w-5 h-5" />
                <span>Issue New Ticket (#{clinicData.nextTicketCounter})</span>
              </button>

              <button
                onClick={handleLoad8DemoCalls}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold text-xs sm:text-sm transition"
              >
                <Sparkles className="w-4 h-4" />
                <span>Reload 8-Room Demo Data</span>
              </button>

              <button
                onClick={() => setConfirmResetModal(true)}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 font-bold text-xs sm:text-sm transition"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Reset New Day</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* SECTION B: CLINIC PROFILE, WAIT TIME VISIBILITY & PATIENT-ONLY SECURITY */}
            <form
              onSubmit={handleSaveClinicProfile}
              className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4 h-fit"
            >
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <Building2 className="w-5 h-5 text-blue-900" />
                <h3 className="text-lg font-black text-slate-900">
                  Clinic Profile &amp; Wait Time Formula
                </h3>
              </div>

              <div>
                <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                  Clinic Name
                </label>
                <input
                  type="text"
                  value={settingsForm.clinicName}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, clinicName: e.target.value })
                  }
                  placeholder="e.g., Specialist Clinic 1"
                  className="w-full rounded-xl border-2 border-slate-300 px-3.5 py-2.5 text-base font-bold text-slate-900 focus:outline-none focus:border-blue-800"
                />
              </div>

              <div>
                <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                  Subtitle / Department
                </label>
                <input
                  type="text"
                  value={settingsForm.subtitle}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, subtitle: e.target.value })
                  }
                  placeholder="e.g., Outpatient & Specialist Department"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold text-slate-800"
                />
              </div>

              {/* SHOW / HIDE AVERAGE WAITING TIME OPTION */}
              <div className="bg-slate-50 border-2 border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="block text-xs font-extrabold uppercase tracking-wider text-slate-700">
                      Average Waiting Time Display
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      Show or hide the Estimated Waiting Time box on TV &amp; Patient screens
                    </span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase ${
                      settingsForm.showWaitTimeOnTv || settingsForm.showWaitTimeOnPatient
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {settingsForm.showWaitTimeOnTv && settingsForm.showWaitTimeOnPatient
                      ? 'SHOWN'
                      : !settingsForm.showWaitTimeOnTv && !settingsForm.showWaitTimeOnPatient
                      ? 'HIDDEN'
                      : 'PARTIAL'}
                  </span>
                </div>

                {/* Quick Master Show / Hide Buttons */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleWaitTimeVisibility(true, true)}
                    className={`py-2.5 px-3 rounded-xl text-xs font-black inline-flex items-center justify-center gap-1.5 border-2 transition ${
                      settingsForm.showWaitTimeOnTv && settingsForm.showWaitTimeOnPatient
                        ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-500'
                    }`}
                  >
                    <Eye className="w-4 h-4" />
                    <span>Show Wait Time</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleWaitTimeVisibility(false, false)}
                    className={`py-2.5 px-3 rounded-xl text-xs font-black inline-flex items-center justify-center gap-1.5 border-2 transition ${
                      !settingsForm.showWaitTimeOnTv && !settingsForm.showWaitTimeOnPatient
                        ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    <EyeOff className="w-4 h-4" />
                    <span>Hide Wait Time</span>
                  </button>
                </div>

                {/* Per-Screen Fine Control (TV Display vs Patient Portal) */}
                <div className="pt-2 border-t border-slate-200/80 space-y-2">
                  <label className="flex items-center justify-between gap-2 cursor-pointer text-xs font-bold text-slate-800">
                    <span>Show on Waiting Room TV Display</span>
                    <input
                      type="checkbox"
                      checked={settingsForm.showWaitTimeOnTv !== false}
                      onChange={(e) =>
                        handleToggleWaitTimeVisibility(
                          e.target.checked,
                          settingsForm.showWaitTimeOnPatient !== false
                        )
                      }
                      className="w-4 h-4 accent-emerald-700 rounded"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 cursor-pointer text-xs font-bold text-slate-800">
                    <span>Show on Patient Queue Check &amp; Tickets</span>
                    <input
                      type="checkbox"
                      checked={settingsForm.showWaitTimeOnPatient !== false}
                      onChange={(e) =>
                        handleToggleWaitTimeVisibility(
                          settingsForm.showWaitTimeOnTv !== false,
                          e.target.checked
                        )
                      }
                      className="w-4 h-4 accent-emerald-700 rounded"
                    />
                  </label>
                </div>
              </div>

              {/* PATIENT-ONLY TV & SMARTPHONE SECURITY SETTINGS */}
              <div className="bg-amber-50/70 border-2 border-amber-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-900" />
                  <span className="text-xs font-extrabold uppercase tracking-wider text-amber-950">
                    Patient-Only TV &amp; Mobile Lock Security
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Staff Unlock PIN (to exit Patient-Only TV / Mobile Mode)
                  </label>
                  <input
                    type="text"
                    maxLength={8}
                    value={settingsForm.staffPin}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, staffPin: e.target.value })
                    }
                    placeholder="e.g., 1234"
                    className="w-full rounded-xl border border-amber-300 px-3.5 py-2 text-sm font-black tracking-widest text-slate-900 bg-white"
                  />
                </div>

                <label className="flex items-center justify-between gap-2 cursor-pointer text-xs font-bold text-slate-800">
                  <span>Show Scannable Patient QR Code on Waiting Room TV</span>
                  <input
                    type="checkbox"
                    checked={settingsForm.showQrOnTv !== false}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, showQrOnTv: e.target.checked })
                    }
                    className="w-4 h-4 accent-amber-600 rounded"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 cursor-pointer text-xs font-bold text-slate-800">
                  <span>Allow Patients to Take New Ticket on Mobile Link</span>
                  <input
                    type="checkbox"
                    checked={settingsForm.allowPatientSelfTicket === true}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        allowPatientSelfTicket: e.target.checked
                      })
                    }
                    className="w-4 h-4 accent-amber-600 rounded"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                    Moving Average Window
                  </label>
                  <select
                    value={settingsForm.sampleWindowSize}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        sampleWindowSize: Number(e.target.value)
                      })
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold text-slate-900 bg-white"
                  >
                    <option value={5}>Last 5 Patients</option>
                    <option value={10}>Last 10 Patients</option>
                    <option value={20}>Last 20 Patients</option>
                    <option value={9999}>All Today</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                    Baseline Fallback (0 Logs)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min="1"
                      max="120"
                      value={settingsForm.baselineMinutes}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, baselineMinutes: e.target.value })
                      }
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold text-slate-900"
                    />
                    <span className="absolute right-3 top-2.5 text-xs font-bold text-slate-400">
                      min
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <label className="flex items-start gap-3 cursor-pointer bg-emerald-50/70 border border-emerald-200 p-3 rounded-2xl">
                  <input
                    type="checkbox"
                    checked={settingsForm.allowQuickTestRecords}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        allowQuickTestRecords: e.target.checked
                      })
                    }
                    className="w-5 h-5 accent-emerald-700 rounded mt-0.5"
                  />
                  <div>
                    <span className="block text-sm font-extrabold text-slate-900">
                      Include Quick Test Records (&lt; 1 min)
                    </span>
                    <span className="block text-xs text-slate-600 mt-0.5">
                      Keep enabled for instant testing (Call → wait a few seconds → Complete). Disable in live clinics to filter out accidental taps under 1 minute.
                    </span>
                  </div>
                </label>

                <label className="flex items-center gap-3 cursor-pointer px-1">
                  <input
                    type="checkbox"
                    checked={settingsForm.showEmptySlots}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, showEmptySlots: e.target.checked })
                    }
                    className="w-5 h-5 accent-blue-900 rounded"
                  />
                  <span className="text-sm font-bold text-slate-800">
                    Maintain stable minimum 8-card grid on TV Display
                  </span>
                </label>

                <label className="flex items-center gap-3 cursor-pointer px-1">
                  <input
                    type="checkbox"
                    checked={settingsForm.largeElderlyFont}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, largeElderlyFont: e.target.checked })
                    }
                    className="w-5 h-5 accent-blue-900 rounded"
                  />
                  <span className="text-sm font-bold text-slate-800">
                    Extra-Large Queue Digits (Elderly-Friendly Mode)
                  </span>
                </label>
              </div>

              <button
                type="submit"
                className="w-full py-3.5 rounded-2xl bg-blue-900 hover:bg-blue-950 text-white font-black text-sm flex items-center justify-center gap-2 shadow-sm transition"
              >
                <Save className="w-4 h-4" />
                <span>Save Clinic Profile &amp; Formula</span>
              </button>
            </form>

            {/* SECTION C: CONSULTATION ROOMS & TREATING DOCTORS MANAGER */}
            <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <DoorOpen className="w-5 h-5 text-emerald-700" />
                  <h3 className="text-lg font-black text-slate-900">
                    Consultation Rooms &amp; Treating Doctors ({clinicData?.rooms?.length || 0})
                  </h3>
                </div>
                <span className="text-xs font-bold text-emerald-700">
                  {activeRoomsCount} Active Rooms
                </span>
              </div>

              {/* Add New Room & Doctor Form */}
              <form
                onSubmit={handleAddRoom}
                className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5"
              >
                <input
                  type="text"
                  value={newRoomForm.roomNumber}
                  onChange={(e) =>
                    setNewRoomForm({ ...newRoomForm, roomNumber: e.target.value })
                  }
                  placeholder="Room No. (e.g., Room 9)"
                  className="sm:col-span-4 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
                />
                <input
                  type="text"
                  value={newRoomForm.doctorName}
                  onChange={(e) =>
                    setNewRoomForm({ ...newRoomForm, doctorName: e.target.value })
                  }
                  placeholder="Doctor Name (e.g., Dr. Sarah)"
                  className="sm:col-span-5 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
                />
                <button
                  type="submit"
                  className="sm:col-span-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs sm:text-sm py-2 px-3 inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Add Room
                </button>
              </form>

              {/* Existing Rooms List */}
              <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                {(clinicData?.rooms || []).map((room) => (
                  <div
                    key={room.id}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white border border-slate-200 rounded-2xl p-3"
                  >
                    <div className="sm:col-span-4">
                      <label className="block text-[10px] font-bold uppercase text-slate-400">
                        Room Number
                      </label>
                      <input
                        type="text"
                        value={room.roomNumber}
                        onChange={(e) =>
                          handleUpdateRoomRow(room.id, 'roomNumber', e.target.value)
                        }
                        className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-extrabold text-slate-900"
                      />
                    </div>
                    <div className="sm:col-span-6">
                      <label className="block text-[10px] font-bold uppercase text-slate-400">
                        Treating Doctor&apos;s Name
                      </label>
                      <input
                        type="text"
                        value={room.doctorName}
                        onChange={(e) =>
                          handleUpdateRoomRow(room.id, 'doctorName', e.target.value)
                        }
                        className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-bold text-slate-800"
                      />
                    </div>
                    <div className="sm:col-span-2 flex items-center justify-end gap-1.5 pt-2 sm:pt-3">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateRoomRow(room.id, 'active', room.active === false)
                        }
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold ${
                          room.active !== false
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {room.active !== false ? 'Active' : 'Break'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteRoom(room.id)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                        title="Delete Room"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* SECTION C2: DEDICATED MULTILINGUAL & MULTI-GENDER VOICE ANNOUNCEMENT SETTINGS */}
          <div className="bg-white rounded-3xl border-2 border-emerald-200 p-6 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
                  <Volume2 className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center flex-wrap gap-2">
                    <h3 className="text-lg sm:text-xl font-black text-slate-900">
                      Voice Announcement Settings (Female &amp; Male • World Languages)
                    </h3>
                    <span
                      className={`text-xs font-black px-2.5 py-0.5 rounded-full ${
                        settingsForm.voiceEnabled
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {settingsForm.voiceEnabled ? 'VOICE ON' : 'VOICE MUTED'}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-900 border border-blue-200">
                      <Globe className="w-3.5 h-3.5" />
                      {WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage || 'en']?.label} •{' '}
                      {(settingsForm.voiceGender || 'female').toUpperCase()}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-500">
                    Choose between Female &amp; Male voices across 14 major world languages (English, Malay, Arabic, Chinese, Spanish, French, German, Russian, Japanese, Korean, Hindi, Tamil, Italian &amp; Portuguese).
                  </p>
                </div>
              </div>

              {/* Quick Voice Presets */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSettingsForm((prev) => ({
                      ...prev,
                      voiceEnabled: true,
                      chimeEnabled: true,
                      voiceRate: 0.82,
                      voicePitch: prev.voiceGender === 'male' ? 0.9 : 1.08,
                      voiceVolume: 1.0,
                      repeatAnnouncementCount: 2,
                      digitByDigitSpeech: true
                    }))
                  }
                  className="px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-extrabold transition"
                >
                  👵 Senior-Friendly Preset (Slower + Repeat 2x)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSettingsForm((prev) => ({
                      ...prev,
                      voiceEnabled: true,
                      chimeEnabled: true,
                      voiceRate: 0.94,
                      voicePitch: prev.voiceGender === 'male' ? 0.94 : 1.06,
                      voiceVolume: 1.0,
                      repeatAnnouncementCount: 1,
                      digitByDigitSpeech: true
                    }))
                  }
                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition"
                >
                  🏥 Standard Clinic Preset (1x)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left: Master Switches, Language, Gender, Voice Selector & Audio Sliders */}
              <div className="lg:col-span-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label
                    className={`flex items-center justify-between p-3.5 rounded-2xl border-2 cursor-pointer transition ${
                      settingsForm.voiceEnabled
                        ? 'border-emerald-500 bg-emerald-50/60'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div>
                      <span className="block text-sm font-black text-slate-900">
                        Voice Announcement
                      </span>
                      <span className="block text-xs text-slate-500">
                        Speak queue &amp; room
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={settingsForm.voiceEnabled}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, voiceEnabled: e.target.checked })
                      }
                      className="w-5 h-5 accent-emerald-700 rounded"
                    />
                  </label>

                  <label
                    className={`flex items-center justify-between p-3.5 rounded-2xl border-2 cursor-pointer transition ${
                      settingsForm.chimeEnabled
                        ? 'border-amber-400 bg-amber-50/60'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div>
                      <span className="block text-sm font-black text-slate-900">
                        &ldquo;Ding-Dong&rdquo; Chime
                      </span>
                      <span className="block text-xs text-slate-500">
                        Alert tone before speech
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={settingsForm.chimeEnabled}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, chimeEnabled: e.target.checked })
                      }
                      className="w-5 h-5 accent-amber-600 rounded"
                    />
                  </label>
                </div>

                {/* World Language & Voice Gender Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-6">
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                      Announcement Language
                    </label>
                    <select
                      value={settingsForm.voiceLanguage || 'en'}
                      onChange={(e) => handleSelectVoiceLanguage(e.target.value)}
                      className="w-full rounded-xl border-2 border-slate-300 px-3 py-2.5 text-sm font-bold text-slate-900 bg-white focus:outline-none focus:border-emerald-600"
                    >
                      {Object.values(WORLD_VOICE_LANGUAGES).map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.label} — {lang.nativeName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-6">
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                      Voice Gender
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
                      <button
                        type="button"
                        onClick={() => handleSelectVoiceGender('female')}
                        className={`py-2 px-2 rounded-lg text-xs font-black transition ${
                          settingsForm.voiceGender === 'female'
                            ? 'bg-emerald-700 text-white shadow-sm'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        👩 Female
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectVoiceGender('male')}
                        className={`py-2 px-2 rounded-lg text-xs font-black transition ${
                          settingsForm.voiceGender === 'male'
                            ? 'bg-blue-900 text-white shadow-sm'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        👨 Male
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectVoiceGender('any')}
                        className={`py-2 px-2 rounded-lg text-xs font-black transition ${
                          settingsForm.voiceGender === 'any'
                            ? 'bg-slate-800 text-white shadow-sm'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        🎙️ Auto
                      </button>
                    </div>
                  </div>
                </div>

                {/* Device / Browser Specific Voice Selector */}
                <div>
                  <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                    Preferred Voice Engine (Device / Browser)
                  </label>
                  <select
                    value={settingsForm.preferredVoiceURI}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, preferredVoiceURI: e.target.value })
                    }
                    className="w-full rounded-xl border-2 border-slate-300 px-3.5 py-2.5 text-sm font-bold text-slate-900 bg-white focus:outline-none focus:border-emerald-600"
                  >
                    <option value="">
                      Auto — Best{' '}
                      {WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage || 'en']?.label}{' '}
                      {settingsForm.voiceGender === 'male'
                        ? 'Male'
                        : settingsForm.voiceGender === 'female'
                        ? 'Female'
                        : 'Available'}{' '}
                      Voice
                    </option>
                    {matchingLanguageVoices.length > 0 && (
                      <optgroup
                        label={`Installed ${
                          WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage || 'en']?.label
                        } Voices (${matchingLanguageVoices.length})`}
                      >
                        {matchingLanguageVoices.map((v) => {
                          const g = detectVoiceGender(v);
                          const gTag =
                            g === 'female' ? ' [Female]' : g === 'male' ? ' [Male]' : '';
                          return (
                            <option key={v.voiceURI} value={v.voiceURI}>
                              {v.name} ({v.lang}){gTag}
                            </option>
                          );
                        })}
                      </optgroup>
                    )}
                    {otherInstalledVoices.length > 0 && (
                      <optgroup
                        label={`All Other Installed World Voices (${otherInstalledVoices.length})`}
                      >
                        {otherInstalledVoices.map((v) => {
                          const g = detectVoiceGender(v);
                          const gTag =
                            g === 'female' ? ' [Female]' : g === 'male' ? ' [Male]' : '';
                          return (
                            <option key={v.voiceURI} value={v.voiceURI}>
                              {v.name} ({v.lang}){gTag}
                            </option>
                          );
                        })}
                      </optgroup>
                    )}
                  </select>
                  <p className="text-xs text-slate-500 mt-1">
                    Active voice selected:{' '}
                    <strong className="text-emerald-800">
                      {selectBestWorldVoice(
                        availableVoices,
                        settingsForm.voiceLanguage || 'en',
                        settingsForm.voiceGender || 'female',
                        settingsForm.preferredVoiceURI
                      )?.name ||
                        `System TTS Fallback (${
                          WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage || 'en']
                            ?.defaultLocale
                        })`}
                    </strong>
                    {matchingLanguageVoices.length === 0 && (
                      <span className="block text-amber-700 font-semibold mt-0.5">
                        Note: No dedicated{' '}
                        {WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage || 'en']?.label} voice
                        pack was reported by this browser. Use Microsoft Edge / Chrome or install the OS language speech pack for native voices.
                      </span>
                    )}
                  </p>
                </div>

                {/* Speed, Pitch & Volume Sliders */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 mb-1">
                      Speed ({settingsForm.voiceRate}x)
                    </label>
                    <input
                      type="range"
                      min="0.6"
                      max="1.2"
                      step="0.05"
                      value={settingsForm.voiceRate}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          voiceRate: parseFloat(e.target.value)
                        })
                      }
                      className="w-full accent-emerald-700"
                    />
                    <span className="text-[11px] text-slate-500">0.80–0.88x ideal for seniors</span>
                  </div>

                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 mb-1">
                      Pitch ({settingsForm.voicePitch})
                    </label>
                    <input
                      type="range"
                      min="0.75"
                      max="1.4"
                      step="0.05"
                      value={settingsForm.voicePitch}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          voicePitch: parseFloat(e.target.value)
                        })
                      }
                      className="w-full accent-emerald-700"
                    />
                    <span className="text-[11px] text-slate-500">
                      0.85–0.95 Male • 1.05–1.15 Female
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 mb-1">
                      Volume ({Math.round((settingsForm.voiceVolume || 1) * 100)}%)
                    </label>
                    <input
                      type="range"
                      min="0.2"
                      max="1.0"
                      step="0.1"
                      value={settingsForm.voiceVolume}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          voiceVolume: parseFloat(e.target.value)
                        })
                      }
                      className="w-full accent-emerald-700"
                    />
                    <span className="text-[11px] text-slate-500">TV output volume</span>
                  </div>
                </div>

                {/* Number Speech Style & Auto-Repeat */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                      Queue Number Speech Style
                    </label>
                    <select
                      value={settingsForm.digitByDigitSpeech ? 'digit' : 'full'}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          digitByDigitSpeech: e.target.value === 'digit'
                        })
                      }
                      className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs sm:text-sm font-bold text-slate-900 bg-white"
                    >
                      <option value="digit">
                        Digit by Digit (
                        {formatTicketNumberWorldSpeech(
                          '1016',
                          settingsForm.voiceLanguage || 'en',
                          true
                        )}
                        )
                      </option>
                      <option value="full">Full Number (1016)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                      Auto-Repeat Announcement
                    </label>
                    <select
                      value={settingsForm.repeatAnnouncementCount}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          repeatAnnouncementCount: Number(e.target.value)
                        })
                      }
                      className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs sm:text-sm font-bold text-slate-900 bg-white"
                    >
                      <option value={1}>Speak Once (1x)</option>
                      <option value={2}>Repeat Twice Consecutively (2x)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Right: Announcement Script, Bilingual Mode, Live Preview & Voice Test Simulator */}
              <div className="lg:col-span-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                      Opening Phrase
                    </label>
                    <input
                      type="text"
                      dir={
                        WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage || 'en']?.rtl
                          ? 'rtl'
                          : 'ltr'
                      }
                      value={settingsForm.greetingPhrase}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, greetingPhrase: e.target.value })
                      }
                      placeholder="Opening phrase"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">
                      Closing Phrase
                    </label>
                    <input
                      type="text"
                      dir={
                        WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage || 'en']?.rtl
                          ? 'rtl'
                          : 'ltr'
                      }
                      value={settingsForm.closingPhrase}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, closingPhrase: e.target.value })
                      }
                      placeholder="Closing phrase"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold text-slate-900"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="flex items-center gap-3 cursor-pointer bg-slate-50 border border-slate-200 p-3 rounded-2xl">
                    <input
                      type="checkbox"
                      checked={settingsForm.announceDoctorName}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          announceDoctorName: e.target.checked
                        })
                      }
                      className="w-5 h-5 accent-emerald-700 rounded"
                    />
                    <span className="text-xs sm:text-sm font-bold text-slate-800">
                      Include treating doctor&apos;s name in spoken announcement
                    </span>
                  </label>

                  {settingsForm.voiceLanguage !== 'en' && (
                    <label className="flex items-center gap-3 cursor-pointer bg-blue-50/70 border border-blue-200 p-3 rounded-2xl">
                      <input
                        type="checkbox"
                        checked={settingsForm.bilingualEnglish}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            bilingualEnglish: e.target.checked
                          })
                        }
                        className="w-5 h-5 accent-blue-800 rounded"
                      />
                      <span className="text-xs sm:text-sm font-bold text-blue-950">
                        Bilingual Mode: Follow{' '}
                        {WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage]?.label} announcement
                        with English
                      </span>
                    </label>
                  )}
                </div>

                {/* Live Script Preview Box */}
                <div className="bg-emerald-950 text-white rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-400">
                      Live Spoken Script Preview (
                      {WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage || 'en']?.label} •{' '}
                      {(settingsForm.voiceGender || 'female').toUpperCase()})
                    </span>
                    <span className="text-[11px] font-bold text-emerald-300">
                      Repeat: {settingsForm.repeatAnnouncementCount}x
                    </span>
                  </div>
                  <p
                    dir={
                      WORLD_VOICE_LANGUAGES[settingsForm.voiceLanguage || 'en']?.rtl
                        ? 'rtl'
                        : 'ltr'
                    }
                    className="text-sm sm:text-base font-bold leading-relaxed text-emerald-50"
                  >
                    &ldquo;
                    {buildWorldAnnouncementText(
                      voiceTestSample.number,
                      voiceTestSample.roomNumber,
                      {
                        voiceLanguage: settingsForm.voiceLanguage || 'en',
                        doctorName: voiceTestSample.doctorName,
                        announceDoctorName: settingsForm.announceDoctorName,
                        digitByDigitSpeech: settingsForm.digitByDigitSpeech,
                        greetingPhrase: settingsForm.greetingPhrase,
                        closingPhrase: settingsForm.closingPhrase
                      }
                    )}
                    &rdquo;
                  </p>
                  {settingsForm.bilingualEnglish && settingsForm.voiceLanguage !== 'en' && (
                    <p className="text-xs sm:text-sm font-semibold text-amber-200 border-t border-emerald-800 pt-2">
                      + EN: &ldquo;
                      {buildWorldAnnouncementText(
                        voiceTestSample.number,
                        voiceTestSample.roomNumber,
                        {
                          voiceLanguage: 'en',
                          doctorName: voiceTestSample.doctorName,
                          announceDoctorName: settingsForm.announceDoctorName,
                          digitByDigitSpeech: settingsForm.digitByDigitSpeech,
                          greetingPhrase: WORLD_VOICE_LANGUAGES.en.defaultGreeting,
                          closingPhrase: WORLD_VOICE_LANGUAGES.en.defaultClosing
                        }
                      )}
                      &rdquo;
                    </p>
                  )}
                </div>

                {/* Live Voice Simulator inside Settings */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                    Voice Call Test Simulator
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={voiceTestSample.number}
                      onChange={(e) =>
                        setVoiceTestSample({ ...voiceTestSample, number: e.target.value })
                      }
                      placeholder="Number"
                      className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-black uppercase bg-white"
                    />
                    <input
                      type="text"
                      value={voiceTestSample.roomNumber}
                      onChange={(e) =>
                        setVoiceTestSample({ ...voiceTestSample, roomNumber: e.target.value })
                      }
                      placeholder="Room"
                      className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
                    />
                    <input
                      type="text"
                      value={voiceTestSample.doctorName}
                      onChange={(e) =>
                        setVoiceTestSample({ ...voiceTestSample, doctorName: e.target.value })
                      }
                      placeholder="Doctor Name"
                      className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        handleTestVoiceAnnouncement(settingsForm, voiceTestSample)
                      }
                      className="flex-1 py-3 px-4 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-sm transition"
                    >
                      <Volume2 className="w-4 h-4" />
                      <span>Test Voice Announcement</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleStopVoiceNow}
                      className="py-3 px-3.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-xs sm:text-sm transition"
                    >
                      Stop
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSaveClinicProfile()}
                      className="flex-1 py-3 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-sm transition"
                    >
                      <Save className="w-4 h-4" />
                      <span>Save Voice Settings</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* SECTION D: ACTUAL CONSULTATION TIME LOG TABLE (AUDIT TRAIL) */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <History className="w-5 h-5 text-blue-900" />
                <div>
                  <h3 className="text-lg font-black text-slate-900">
                    Actual Consultation Time Logs ({clinicData?.completedLogs?.length || 0} Records)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Every time a doctor taps <strong>Complete</strong>, the actual duration{' '}
                    <code>(Completed Time - Called Time)</code> is logged here to calculate patient waiting time estimates.
                  </p>
                </div>
              </div>

              {(clinicData?.completedLogs?.length || 0) > 0 && (
                <button
                  onClick={handleClearCompletedTimeLogs}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition"
                >
                  Clear Time Logs (Test From 0 Records)
                </button>
              )}
            </div>

            {(clinicData?.completedLogs || []).length === 0 ? (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-1">
                <p className="font-extrabold text-amber-950">
                  No Completed Consultations Logged Today (0 Records)
                </p>
                <p className="text-xs sm:text-sm text-amber-900">
                  The system is currently using the Baseline Fallback ({clinicData.baselineMinutes} min). Open the{' '}
                  <strong>Doctor&apos;s Phone</strong> tab and tap <strong>Complete</strong> to activate real-time average calculations immediately!
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-extrabold uppercase text-slate-500">
                      <th className="py-3 px-3">Queue Number</th>
                      <th className="py-3 px-3">Room</th>
                      <th className="py-3 px-3">Treating Doctor</th>
                      <th className="py-3 px-3">Time Called</th>
                      <th className="py-3 px-3">Time Completed</th>
                      <th className="py-3 px-3 text-right">Actual Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[...(clinicData?.completedLogs || [])]
                      .reverse()
                      .slice(0, 20)
                      .map((logItem) => {
                        const isIncludedInSample = validCompletedRecords.some(
                          (v) => v.id === logItem.id
                        );
                        return (
                          <tr key={logItem.id} className="hover:bg-slate-50">
                            <td className="py-3 px-3 font-black text-base tabular-nums text-slate-950">
                              #{logItem.number}
                            </td>
                            <td className="py-3 px-3 font-bold text-slate-800">
                              {logItem.roomNumber}
                            </td>
                            <td className="py-3 px-3 font-semibold text-slate-700">
                              {logItem.doctorName}
                            </td>
                            <td className="py-3 px-3 text-slate-600 tabular-nums">
                              {formatClockTimeEN(logItem.calledAt)}
                            </td>
                            <td className="py-3 px-3 text-slate-600 tabular-nums">
                              {formatClockTimeEN(logItem.completedAt)}
                            </td>
                            <td className="py-3 px-3 text-right">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-black tabular-nums ${
                                  isIncludedInSample
                                    ? 'bg-emerald-100 text-emerald-900'
                                    : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                {formatStopwatch(logItem.durationSeconds)} (
                                {formatDurationEN(logItem.durationSeconds)})
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </main>
      )}

      {/* ========================================================================
          MULTI-TENANT SAAS CLINIC SWITCHER / CREATOR MODAL
         ======================================================================== */}
      {showWorkspaceModal && !publicLockedMode && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-extrabold uppercase text-blue-800">
                  Multi-Clinic SaaS
                </span>
                <h3 className="text-xl font-black text-slate-900">
                  Switch or Create Clinic Workspace
                </h3>
              </div>
              <button
                onClick={() => setShowWorkspaceModal(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto">
              {availableWorkspaces.map((ws) => (
                <button
                  key={ws.slug}
                  onClick={() => switchWorkspace(ws.slug)}
                  className={`w-full p-3.5 rounded-2xl border-2 text-left flex items-center justify-between transition ${
                    ws.slug === workspaceSlug
                      ? 'border-blue-900 bg-blue-50'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div>
                    <p className="font-black text-base text-slate-900">{ws.clinicName}</p>
                    <p className="text-xs text-slate-500">Tenant ID: {ws.slug}</p>
                  </div>
                  {ws.slug === workspaceSlug && (
                    <span className="px-2.5 py-1 rounded-full bg-blue-900 text-white text-xs font-bold">
                      Active
                    </span>
                  )}
                </button>
              ))}
            </div>

            <form
              onSubmit={handleCreateOrSwitchWorkspace}
              className="pt-4 border-t border-slate-200 space-y-2.5"
            >
              <label className="block text-xs font-extrabold uppercase text-slate-600">
                Add New SaaS Clinic
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newClinicNameInput}
                  onChange={(e) => setNewClinicNameInput(e.target.value)}
                  placeholder="e.g., Orthopedic Specialist Clinic"
                  className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold"
                />
                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-blue-900 text-white font-bold text-sm"
                >
                  Add
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================
          NEW QUEUE TICKET ISSUED MODAL (WITH DIRECT PATIENT QR CODE)
         ======================================================================== */}
      {issuedTicketModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl text-center space-y-4 border-4 border-blue-950">
            <span className="inline-block px-3 py-1 rounded-full bg-blue-100 text-blue-900 text-xs font-black uppercase">
              Official Queue Ticket
            </span>
            <h3 className="text-lg font-extrabold text-slate-800">
              {issuedTicketModal.clinicName}
            </h3>
            <div className="py-4 bg-slate-50 rounded-2xl border-2 border-dashed border-slate-300">
              <p className="text-xs font-bold uppercase text-slate-500">Your Queue Number</p>
              <div className="text-6xl font-black tabular-nums text-slate-950 my-1">
                {issuedTicketModal.number}
              </div>
            </div>

            {/* Scannable Ticket QR Code for Patient's Phone */}
            <div className="bg-slate-950 text-white rounded-2xl p-3 flex items-center gap-3 text-left">
              <QrCodeSvg
                value={buildDeviceShareUrl('patient', issuedTicketModal.number)}
                size={72}
                className="p-1 shrink-0"
              />
              <div>
                <span className="text-[10px] font-black uppercase text-amber-400">
                  Scan With Smartphone
                </span>
                <p className="text-xs font-bold text-white leading-snug mt-0.5">
                  Monitor Ticket #{issuedTicketModal.number} &amp; Live TV Calls on Your Phone
                </p>
              </div>
            </div>

            <div className="text-sm text-slate-600 space-y-1">
              <p>
                Patients waiting ahead: <strong>{issuedTicketModal.aheadCount} patients</strong>
              </p>
              {clinicData?.showWaitTimeOnPatient !== false && (
                <>
                  <p>
                    Estimated waiting time: <strong>~{issuedTicketModal.estMinutes} min</strong>
                  </p>
                  <p className="text-xs text-emerald-700 font-bold">
                    Expected call time around {issuedTicketModal.estClockTime}
                  </p>
                </>
              )}
            </div>
            <div className="flex gap-2 pt-2">
              <button
                onClick={() => {
                  setIssuedTicketModal(null);
                  setActiveTab('patient');
                }}
                className="flex-1 py-3 rounded-xl bg-blue-950 text-amber-400 font-black text-sm"
              >
                Track Queue Status
              </button>
              <button
                onClick={() => setIssuedTicketModal(null)}
                className="px-4 py-3 rounded-xl bg-slate-100 text-slate-700 font-bold text-sm"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          CONNECT WAITING ROOM TV & PATIENT SMARTPHONE HUB MODAL
         ======================================================================== */}
      {showConnectModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 sm:p-7 shadow-2xl space-y-6 my-auto">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-900 text-xs font-black uppercase">
                  <Lock className="w-3.5 h-3.5" /> Patient-Only Display &amp; Mobile Links
                </span>
                <h3 className="text-xl sm:text-2xl font-black text-slate-900 mt-1.5">
                  Connect Waiting Room TV &amp; Patient Smartphones
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                  Both modes below are <strong>strictly locked for patients only</strong> — the{' '}
                  <em>Doctor&apos;s Phone</em> and <em>Settings</em> tabs are completely hidden and protected by your Staff PIN (<strong>{clinicData?.staffPin || '1234'}</strong>).
                </p>
              </div>
              <button
                onClick={() => setShowConnectModal(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* CARD 1: WAITING ROOM SMART TV CONNECTION */}
              <div className="bg-slate-950 text-white rounded-3xl p-5 flex flex-col justify-between space-y-4 border-2 border-slate-800">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="px-3 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase">
                      1. Waiting Room TV
                    </span>
                    <Monitor className="w-5 h-5 text-amber-400" />
                  </div>
                  <h4 className="text-lg font-black">
                    Patient-Only Waiting Room TV Display
                  </h4>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Displays the 8 large senior-friendly queue numbers, voice announcements, and QR code — with zero admin or doctor buttons visible.
                  </p>

                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-2.5 text-[11px] font-mono text-amber-300 break-all">
                    {waitingRoomTvUrl}
                  </div>

                  <div className="bg-slate-900/70 rounded-2xl p-3 text-xs text-slate-300 space-y-1.5">
                    <p className="font-extrabold text-white">How to Connect to Your Clinic TV:</p>
                    <p>• <strong>Smart TV / Android TV:</strong> Open this TV link in the TV&apos;s web browser &amp; tap Fullscreen.</p>
                    <p>• <strong>HDMI / Wireless Cast:</strong> Click <em>Open TV Window</em> below and drag it to the extended TV screen.</p>
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <button
                    onClick={() => handleLaunchLockedPatientMode('tv')}
                    className="w-full py-3 px-4 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition"
                  >
                    <Tv className="w-4 h-4" />
                    <span>Lock This Screen as Waiting Room TV</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => handleCopyDeviceUrl(waitingRoomTvUrl, 'Waiting Room TV URL')}
                      className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 transition"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy TV Link</span>
                    </button>
                    <button
                      onClick={handleOpenTvInNewWindow}
                      className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open TV Window</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* CARD 2: PATIENT SMARTPHONE QR CODE & LIVE LINK */}
              <div className="bg-blue-50 border-2 border-blue-200 rounded-3xl p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="px-3 py-1 rounded-full bg-blue-900 text-white text-xs font-black uppercase">
                      2. Patient Smartphone
                    </span>
                    <Smartphone className="w-5 h-5 text-blue-900" />
                  </div>
                  <h4 className="text-lg font-black text-slate-900">
                    Scan QR to View on Patient&apos;s Phone
                  </h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Patients scan this QR code (on the Waiting Room TV or counter standee) to check their ticket &amp; watch the live TV board on their own phone.
                  </p>

                  <div className="bg-white border border-blue-200 rounded-2xl p-4 flex flex-col items-center justify-center text-center shadow-sm">
                    <QrCodeSvg value={patientPhoneUrl} size={148} className="p-1.5" />
                    <span className="text-[11px] font-extrabold text-blue-950 mt-2">
                      {clinicData.clinicName} — Live Patient QR
                    </span>
                  </div>

                  <div className="bg-white border border-blue-200 rounded-xl p-2.5 text-[11px] font-mono text-blue-900 break-all">
                    {patientPhoneUrl}
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <button
                    onClick={() => handleLaunchLockedPatientMode('patient')}
                    className="w-full py-3 px-4 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition"
                  >
                    <Smartphone className="w-4 h-4" />
                    <span>Preview Patient-Only Phone View</span>
                  </button>

                  <button
                    onClick={() => handleCopyDeviceUrl(patientPhoneUrl, 'Patient Smartphone Link')}
                    className="w-full py-2.5 px-3 rounded-xl bg-white hover:bg-blue-100 border border-blue-300 text-blue-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Patient Phone Link</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          STAFF PIN UNLOCK MODAL (EXITS PATIENT-ONLY TV / PHONE MODE)
         ======================================================================== */}
      {showStaffUnlockModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleVerifyStaffPin}
            className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-slate-900">
                <Unlock className="w-5 h-5 text-blue-900" />
                <h3 className="text-lg font-black">Clinic Staff Unlock</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowStaffUnlockModal(false)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-slate-600">
              This screen is locked in <strong>Patient-Only Mode</strong>. Enter the clinic Staff PIN to access Doctor&apos;s Phone and Settings.
            </p>

            <div>
              <input
                type="password"
                inputMode="numeric"
                autoFocus
                value={staffPinInput}
                onChange={(e) => {
                  setStaffPinInput(e.target.value);
                  setStaffPinError('');
                }}
                placeholder="Enter Staff PIN"
                className="w-full rounded-2xl border-2 border-slate-300 px-4 py-3 text-center text-2xl font-black tracking-widest text-slate-950 focus:outline-none focus:border-blue-900"
              />
              {staffPinError && (
                <p className="text-xs font-bold text-rose-600 mt-1.5 text-center">
                  {staffPinError}
                </p>
              )}
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="submit"
                className="flex-1 py-3 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-black text-sm"
              >
                Unlock Admin View
              </button>
              <button
                type="button"
                onClick={() => setShowStaffUnlockModal(false)}
                className="px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================================================================
          RESET NEW DAY CONFIRMATION MODAL
         ======================================================================== */}
      {confirmResetModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-700">
              <AlertCircle className="w-7 h-7 shrink-0" />
              <h3 className="text-lg font-black">Reset All Queue &amp; Time Logs Today?</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              This will clear all active TV numbers, the waiting queue, and today&apos;s consultation time logs, resetting the ticket counter back to <strong>1001</strong>.
            </p>
            <div className="flex gap-2 pt-2">
              <button
                onClick={handleResetQueueDay}
                className="flex-1 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm"
              >
                Yes, Reset Now
              </button>
              <button
                onClick={() => setConfirmResetModal(false)}
                className="flex-1 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
