// Tutorial tour content, one tour per role group. Steps point at elements
// marked with data-tour="..." in the layouts / pages; a step whose element is
// not on screen for this user (e.g. a menu their role does not have) is left
// out. A step with a path opens that page while it is shown; when the tour
// ends (finished or skipped) the user is taken back to homePath.
// Text follows docs/user-guide.
import type { UserRole } from "../../types";
import { adminPath, driverPath } from "../../utils/urls";

export type TourKey = "admin" | "client" | "driver";

export interface TourStep {
  /** data-tour value of the element to highlight; omit for a centred intro card. */
  target?: string;
  title: string;
  description: string;
  /** Page shown behind this step (the tour navigates there); omit to stay on the tour's homePath. */
  path?: string;
}

export interface TourDef {
  key: TourKey;
  /** Raise to show the tour again (once) to everyone who already saw an older one. */
  version: number;
  /** Page the tour starts and ends on; "Panduan" opens this page first. */
  homePath: string;
  steps: TourStep[];
}

export function tourKeyForRole(role: UserRole | undefined): TourKey | null {
  if (role === "Superadmin" || role === "Admin") return "admin";
  if (role === "Client") return "client";
  if (role === "Driver") return "driver";
  return null;
}

const PANDUAN_STEP: TourStep = {
  target: "header-panduan",
  title: "Buka panduan lagi kapan saja",
  description: "Klik <b>Panduan</b> untuk mengulang tur ini. Panduan lengkap juga tersedia di dokumen User Guide.",
};

const ADMIN: TourDef = {
  key: "admin",
  version: 1,
  homePath: adminPath("/"),
  steps: [
    {
      title: "Selamat datang di Portal Admin GMS",
      description:
        "Tur singkat ini menunjukkan menu utama. Gunakan <b>Selanjutnya</b> dan <b>Kembali</b>, atau <b>Lewati</b> jika sudah paham.",
    },
    { target: "nav-dashboard", title: "Dashboard", description: "Ringkasan pengiriman hari ini, status, dan KPI." },
    {
      target: "nav-buat",
      path: adminPath("/pengiriman/baru"),
      title: "Buat Pengiriman",
      description:
        "Terbitkan AWB baru: satu per satu lewat form, atau banyak sekaligus lewat <b>Bulk Upload</b>. Nomor AWB dibuat otomatis oleh sistem.",
    },
    {
      target: "nav-data",
      path: adminPath("/pengiriman"),
      title: "Data Pengiriman",
      description:
        "Cari AWB, ubah status & timeline, cetak/unduh resi PDF, salin link resi, dan kirim email ke pengirim/penerima.",
    },
    { target: "nav-recovery", path: adminPath("/pemulihan-order"), title: "Pemulihan Order", description: "Tangani order yang perlu ditinjau atau dipulihkan." },
    { target: "nav-armada", path: adminPath("/armada"), title: "Master Data", description: "Kelola armada, kota & titik transit, rate publish, dan layanan." },
    { target: "nav-users", path: adminPath("/users"), title: "Akun & Client", description: "Tambah User Admin, User Driver, Client, dan Mitra beserta hak aksesnya." },
    {
      target: "nav-laporan",
      path: adminPath("/pengaturan/laporan-otomatis"),
      title: "Pengaturan",
      description: "Atur tracking, informasi CS, hari libur, dan <b>Laporan Otomatis</b> email harian per Client ID.",
    },
    { target: "nav-audit", path: adminPath("/audit-log"), title: "Audit Log", description: "Semua aksi penting tercatat di sini: siapa, kapan, dan apa yang diubah." },
    { target: "header-notif", title: "Notifikasi", description: "Pemberitahuan terbaru, misalnya permintaan pembatalan atau klaim order driver." },
    { target: "header-akun", title: "Pengaturan Akun", description: "Ubah nama, foto profil, dan password Anda." },
    PANDUAN_STEP,
  ],
};

const CLIENT: TourDef = {
  key: "client",
  version: 1,
  homePath: adminPath("/"),
  steps: [
    {
      title: "Selamat datang di Portal Client GMS",
      description:
        "Tur singkat ini menunjukkan menu yang bisa Anda gunakan. Gunakan <b>Selanjutnya</b> dan <b>Kembali</b>, atau <b>Lewati</b> jika sudah paham.",
    },
    { target: "nav-dashboard", title: "Dashboard", description: "Ringkasan pengiriman perusahaan Anda." },
    {
      target: "nav-buat",
      path: adminPath("/pengiriman/baru"),
      title: "Buat Pengiriman",
      description: "Buat order baru satu per satu, atau banyak sekaligus lewat <b>Bulk Upload</b>. Nomor AWB dibuat otomatis.",
    },
    {
      target: "nav-data",
      path: adminPath("/pengiriman"),
      title: "Data Pengiriman",
      description: "Lihat semua pengiriman Anda, status terkini, unduh resi PDF, dan salin link resi untuk dibagikan.",
    },
    { target: "nav-feedback", path: adminPath("/feedback"), title: "Feedback Customer", description: "Lihat masukan dari penerima atas pengiriman Anda." },
    { target: "nav-armada", path: adminPath("/armada"), title: "Master Data", description: "Informasi armada, kota tujuan, rate publish, dan layanan yang tersedia." },
    { target: "header-notif", title: "Notifikasi", description: "Pemberitahuan terbaru tentang pengiriman Anda." },
    { target: "header-akun", title: "Pengaturan Akun", description: "Ubah nama, foto profil, dan password Anda." },
    PANDUAN_STEP,
  ],
};

const DRIVER: TourDef = {
  key: "driver",
  version: 1,
  homePath: driverPath("/"),
  steps: [
    {
      title: "Selamat datang di Portal Driver",
      description: "Tur singkat ini menunjukkan cara memakai aplikasi. Ketuk <b>Selanjutnya</b>, atau <b>Lewati</b> jika sudah paham.",
    },
    { target: "driver-scan", title: "Scan AWB", description: "Buka kamera untuk memindai QR/barcode di resi, lalu perbarui status pengiriman." },
    { target: "driver-manual", title: "Isi AWB Manual", description: "Jika QR tidak terbaca, ketik nomor AWB di sini." },
    { target: "driver-truck", title: "Unit Truck Anda", description: "Unit truk yang tertaut ke akun Anda. Tombol <b>Butuh Bantuan?</b> menghubungi Admin lewat WhatsApp." },
    { target: "driver-tabs", title: "Ringkasan Tugas", description: "Ketuk <b>Aktif</b>, <b>Selesai</b>, atau <b>Kendala</b> untuk melihat daftar pengiriman Anda." },
    {
      target: "driver-terbuka",
      title: "Pesanan Terbuka",
      description:
        "Pesanan yang belum ditugaskan ke driver mana pun. Anda hanya bisa mengambil pesanan baru jika tidak sedang memegang pengiriman yang belum selesai.",
    },
    { target: "driver-riwayat", title: "Data Pengiriman", description: "Tombol ini membuka riwayat semua pengiriman yang pernah Anda bawa." },
    {
      path: driverPath("/riwayat"),
      title: "Halaman Data Pengiriman",
      description: "Di sini daftar semua pengiriman Anda: cari AWB, lihat status, dan buka detailnya. Setelah tur selesai Anda kembali ke beranda.",
    },
    PANDUAN_STEP,
  ],
};

export const TOURS: Record<TourKey, TourDef> = { admin: ADMIN, client: CLIENT, driver: DRIVER };
