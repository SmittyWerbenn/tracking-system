# 3. Cara Login dan Akses Aplikasi

## 3.1 Portal Admin

Portal Admin digunakan oleh **Superadmin, GMS-Admin, Viewer, Client (Admin
Client), dan Mitra**.

1. Buka `https://admin.gms-logistics.id` di browser (disarankan Chrome/Edge di
   komputer, atau browser HP).
2. Halaman **Portal Admin** akan tampil dengan kolom **Email** dan **Password**.
3. Masukkan email dan password akun Anda.
4. Klik tombol **Masuk**.
5. Setelah berhasil, Anda masuk ke **Dashboard**.

> **Penting:** Menu yang tampil di sisi kiri (sidebar) berbeda-beda tergantung
> role akun Anda. Tidak semua pengguna melihat menu yang sama. Lihat bab
> [2. Role dan Hak Akses](role-dan-hak-akses.md).

**Jika akun Anda ber-role Driver:** Anda tidak bisa login di Portal Admin.
Sistem akan menampilkan pesan "Akun Driver menggunakan Portal Driver, bukan di
sini" — silakan buka `https://driver.gms-logistics.id`.

**Detail halaman login:**
- Login form **Email** + **Password**; klik **Masuk**.
- Tombol **Lupa Password?** muncul hanya bila email yang mengetik **terdaftar**
  (email yang tidak dikenal sistem tidak diberi opsi reset).
- Bila ada **akun dinonaktifkan** (Client/Mitra), sistem menampilkan pesan
  sesuai + tautan **Hubungi Admin** (WhatsApp) untuk minta diaktifkan ulang.
- Bila ketik password salah **3× berturut-turut** untuk email yang sama, sistem
  menampilkan peringatan kecil di bawah form bahwa Anda bisa menghubungi admin
  bila lupa password (peringatan hanya langkais; tidak ada lock manual).

## 3.2 Portal Driver

Portal Driver digunakan oleh **Driver** (sopir truk).

1. Buka `https://driver.gms-logistics.id` di browser HP atau komputer.
2. Halaman **Portal Driver** akan tampil dengan kolom Email dan Password.
3. Masukkan email dan password akun Driver Anda.
4. Klik **Masuk**.
5. Setelah berhasil, Anda masuk ke Dashboard Driver.

**Jika akun Anda bukan Driver:** sistem menampilkan "Akun ini bukan akun Driver.
Gunakan Portal Admin untuk login."

> **Catatan:** Login Portal Admin dan Portal Driver memakai akun (email) yang
> sama, tetapi hanya role yang sesuai yang bisa masuk ke masing-masing portal.

## 3.3 Cara Logout

**Di Portal Admin:**
1. Klik tombol **Logout** di pojok kanan atas (di samping nama/avatar Anda).
2. Konfirmasi pada jendela yang muncul.

**Di Portal Driver:**
1. Cari tombol logout di bagian atas/luar Dashboard Driver (ikon keluar/Logout).
2. Konfirmasi jika diminta.

> Setelah logout, Anda akan diarahkan kembali ke halaman login portal tersebut.

## 3.4 Lupa Password

Tidak ada menu "reset password sendiri" di aplikasi ini. Gunakan tautan
**Lupa Password?** pada halaman login:

1. Ketik email akun Anda terlebih dahulu pada kolom Email.
2. Klik **Lupa Password?** (tautan muncul hanya bila email terdaftar).
3. Sistem membuka WhatsApp ke nomor admin yang bertugas (nomor diambil dari
   pengaturan Informasi Bantuan):
   - Akun GMS-Admin → pesan terkirim ke WhatsApp **Superadmin**.
   - Akun lain (Driver, Client, Viewer, Mitra) → pesan terkirim ke WhatsApp **Admin**.
4. Kirim pesan yang sudah terisi otomatis; admin akan membantu mengganti password.

Jika nomor WhatsApp belum dikonfigurasi, sistem menampilkan keterangan "nomor
belum dikonfigurasi" — hubungi admin GMS melalui cara lain.

> **Terlalu banyak percobaan gagal:** sistem membatasi percobaan login hingga
> **maksimal 8 percobaan per 10 menit per kombinasikan email + IP**. Jika
> lewat, sistem menampilkan "Terlalu banyak percobaan login. Coba lagi dalam
> beberapa menit." — tunggu beberapa menit lalu coba lagi (peringatan tidak
> berarti akun dikunci).

## 3.5 Akun Terkunci / Dinonaktifkan

- Jika akun Anda (Client) dinonaktifkan: muncul pesan **"Akun Client Anda
  dinonaktifkan. Hubungi admin GMS."** — hubungi Admin GMS untuk diaktifkan kembali.
- Jika akun Anda (Mitra) dinonaktifkan: muncul pesan **"Akun Mitra Anda
  dinonaktifkan. Hubungi admin GMS."**
- Jika user di nonaktifkan oleh admin, akun tersebut **tidak bisa login** sampai
  diaktifkan kembali.
- Jika salah password lebih dari 3 kali berturut-turut, halaman menampilkan
  peringatan agar menghubungi admin bila lupa password.

## 3.6 Pesan Kesalahan Login yang Umum

| Pesan | Arti & Solusi |
|---|---|
| Email tidak terdaftar. | Email tidak dikenal sistem. Pastikan email benar; jika belum punya akun, minta admin membuatkannya. Tautan "Lupa Password?" tidak muncul untuk email yang tidak terdaftar. |
| Email atau password salah. | Kredensial tidak cocok. Periksa kembali email & password. |
| Akun Client Anda dinonaktifkan. Hubungi admin GMS. | Akun/Client Anda nonaktif — hubungi admin. |
| Akun Mitra Anda dinonaktifkan. Hubungi admin GMS. | Akun/Mitra Anda nonaktif — hubungi admin. |
| Akun Driver menggunakan Portal Driver, bukan di sini. | Akun Driver harus login di driver.gms-logistics.id. |
| Akun ini bukan akun Driver. Gunakan Portal Admin untuk login. | Anda login di Portal Driver memakai akun non-Driver — gunakan admin.gms-logistics.id. |
| Terlalu banyak percobaan login. Coba lagi dalam beberapa menit. | Terlalu sering gagal login (maksimal 8 percobaan per 10 menit per email+IP). Tunggu beberapa menit lalu coba lagi. |

## 3.7 Sesi Login

- Sesuatu yang masuk akan "ingat" selama sampai **24 jam** (atau sesuai
  pengaturan sistem `SESSION_TTL_HOURS`). Setelah itu Anda harus login ulang.
- Login di satu tab tidak otomatis login di tab lain (token disimpan per tab
  browser, di sessionStorage).
- Saat Anda **mengganti password**, semua sesi login lain di perangkat lain akan
  diputus (server mengrevoke semua token aktif) — Anda harus login ulang dengan
  password baru.
- Jika lupa logout di komputer bersama, tutup tab browser atau logout dari menu.
- Logout di satu tab tidak logout di tab lain (token per tab).

## 3.8 Menghubungi Admin GMS

- Tombol **Hubungi Admin** / **Butuh Bantuan?** tersedia di halaman login
  (WhatsApp) dan di Portal Driver. Nomor tujuan diambil dari
  Konfigurasi → Informasi Bantuan yang dikelola Superadmin:
  - **WhatsApp Admin** — tujuan umum (Driver, Client, Viewer, Mitra; juga
    lupa password).
  - **WhatsApp Superadmin** — tujuan lupa password untuk akun GMS-Admin.
- Bila nomor belum dikonfigurasi, tombol menampilkan keterangan bahwa nomor
  belum diatur — hubungi tim GMS melalui cara lain (telepon kantor, email).
## 3.9 Tur Panduan (Tutorial)

- Saat pertama kali login, Superadmin/Admin, Client, dan Driver otomatis
  mendapat **tur singkat** yang menyorot menu-menu utama sesuai role.
- Saat menjelaskan sebuah menu, tur ikut **membuka halaman menu tersebut**
  (mis. Buat Pengiriman, Data Pengiriman, Master Armada) supaya Anda melihat
  isinya. Setelah tur selesai atau dilewati, Anda otomatis **kembali ke
  halaman utama** (Dashboard / beranda Driver).
- Gunakan **Selanjutnya** / **Kembali** untuk berpindah langkah, atau
  **Lewati** (juga tombol Esc) untuk menutup tur.
- Tur yang sudah selesai atau dilewati tidak muncul otomatis lagi untuk akun
  tersebut (tersimpan di server, berlaku di semua perangkat).
- Klik **Panduan** (ikon tanda tanya di header) kapan saja untuk mengulang tur.

---

## 3.10 Asisten GMS (Chatbot AI)

Di HP, tombol bulat di kanan bawah (ikon robot di portal, ikon chat di website publik) (di laptop: bar "Tanya apa saja" di bagian bawah layar) membuka **Asisten GMS**, chatbot AI yang menjawab dalam Bahasa Indonesia (atau Bahasa Inggris jika Anda menulis dalam Bahasa Inggris).

| Lokasi | Yang bisa dijawab |
|---|---|
| Website publik (gms-logistics.id) | Status AWB (ringkas: status, kota asal–tujuan, layanan, estimasi, event terakhir), cek ongkir, info layanan & armada, FAQ, kontak CS |
| Portal Admin (setelah login) | Semua di atas + data GMS sesuai hak akses role Anda: ringkasan dashboard, cari/detail pengiriman, armada, client, mitra, master layanan, Rate Publish, hari libur, feedback |

- Di website publik, chatbot tampil sebagai **Live Chat** (CS merespons 24 jam) dengan daftar topik: Lacak Kiriman, Kiriman Terlambat, Cek Ongkir, Pesan/Ubah Pengiriman, Kerusakan/Kehilangan Barang, Tentang Layanan, Kendala Website, dan Kendala Lainnya. Percakapan tiap topik terpisah dan tersimpan di browser pengunjung sampai 30 hari sejak pesan terakhir; tombol **+** menghapus percakapan topik itu dari browser dan memulai yang baru.
- Chatbot hanya **membaca** data lewat API yang sama dengan aplikasi, dengan sesi login Anda. Client hanya melihat datanya sendiri, dan role tanpa hak akses akan mendapat jawaban "tidak punya akses". Chatbot tidak bisa membuat, mengubah, atau membatalkan data.
- Chatbot tidak pernah menampilkan **Keterangan Internal**, nomor telepon/alamat penerima, atau data milik Client lain.
- Live Chat publik menjawab sendiri sampai tuntas. Pengunjung hanya diarahkan ke CS untuk kasus urgent: barang rusak/hilang/kurang, klaim, ubah atau batalkan pesanan, keadaan darurat, atau bila ia minta bicara dengan orang.
- Jika chatbot gagal atau kuota bulanan habis, ia akan menjawab jujur dan menampilkan tombol **Hubungi CS (WhatsApp)**.
- Batas: 1000 karakter per pesan, sekitar 20 pesan per 10 menit per IP (publik), dan 10 pelacakan AWB per sesi chat.
- Riwayat chat tersimpan per sesi. Admin dengan hak **audit.view** dapat melihat log sesi dan pemakaian biaya bulanan lewat `GET /api/chat/logs`.
