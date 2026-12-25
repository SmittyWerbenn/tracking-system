import {
  CircleHelp, Clock3, Info, MapPinned, MonitorSmartphone, PackageX, SquarePen, Tag, type LucideIcon,
} from "lucide-react";

interface TopicText {
  title: string;
  /** First bubble of the topic, also its preview line until there is a conversation. */
  greeting: string;
  suggestions: string[];
}
/** Keys are sent to the Worker and must match PUBLIC_TOPICS in api-worker/src/chatbot.ts. */
export interface ChatTopic {
  key: string;
  icon: LucideIcon;
  id: TopicText;
  en: TopicText;
}

export const DEFAULT_TOPIC = "lainnya";

export const CHAT_TOPICS: ChatTopic[] = [
  {
    key: "lacak",
    icon: MapPinned,
    id: {
      title: "Lacak Kiriman",
      greeting: "Halo Kak! Boleh kirim nomor AWB-nya? Biar saya cek posisi kirimannya sekarang.",
      suggestions: ["Nomor AWB saya ada di mana?", "Arti status Transit apa ya?"],
    },
    en: {
      title: "Track a Shipment",
      greeting: "Hi! Send me your AWB number and I'll check where your shipment is.",
      suggestions: ["Where can I find my AWB number?", "What does Transit mean?"],
    },
  },
  {
    key: "terlambat",
    icon: Clock3,
    id: {
      title: "Kiriman Terlambat",
      greeting: "Maaf ya Kak, kirimannya jadi bikin menunggu. Boleh minta nomor AWB-nya? Saya cek dulu posisi terakhirnya.",
      suggestions: ["Paket saya belum sampai", "Status saya kok Hold?"],
    },
    en: {
      title: "Late Shipment",
      greeting: "Sorry you've been kept waiting. Could you send me the AWB number so I can check its last position?",
      suggestions: ["My package hasn't arrived", "Why is my shipment on Hold?"],
    },
  },
  {
    key: "ongkir",
    icon: Tag,
    id: {
      title: "Cek Ongkir",
      greeting: "Halo Kak! Mau kirim dari mana ke mana, dan kira-kira beratnya berapa kilo?",
      suggestions: ["Kirim 100 kg Jakarta ke Surabaya", "Berat minimumnya berapa?"],
    },
    en: {
      title: "Shipping Cost",
      greeting: "Hi! Where are you shipping from and to, and roughly how heavy is it?",
      suggestions: ["100 kg from Jakarta to Surabaya", "Is there a minimum weight?"],
    },
  },
  {
    key: "pesan",
    icon: SquarePen,
    id: {
      title: "Pesan/Ubah Pengiriman",
      greeting: "Halo Kak! Mau buat pengiriman baru, atau ada data kiriman yang perlu diubah?",
      suggestions: ["Mau kirim barang, mulai dari mana?", "Mau ubah alamat penerima"],
    },
    en: {
      title: "Book/Change a Shipment",
      greeting: "Hi! Would you like to book a new shipment, or change an existing one?",
      suggestions: ["How do I start shipping with GMS?", "I need to change the delivery address"],
    },
  },
  {
    key: "rusak",
    icon: PackageX,
    id: {
      title: "Kerusakan/Kehilangan Barang",
      greeting: "Maaf ya Kak atas kejadiannya. Boleh ceritakan apa yang rusak atau hilang? Saya bantu arahkan langkahnya.",
      suggestions: ["Barang saya rusak saat diterima", "Ada koli yang kurang"],
    },
    en: {
      title: "Damaged/Lost Goods",
      greeting: "I'm sorry this happened. Can you tell me what was damaged or lost? I'll walk you through the next steps.",
      suggestions: ["My goods arrived damaged", "Some packages are missing"],
    },
  },
  {
    key: "layanan",
    icon: Info,
    id: {
      title: "Tentang Layanan",
      greeting: "Halo Kak! Mau tahu soal layanan yang mana? Kalau masih bingung, ceritakan saja barang dan tujuannya.",
      suggestions: ["Bedanya LTL dan FTL apa?", "Bisa kirim alat berat?"],
    },
    en: {
      title: "About Our Services",
      greeting: "Hi! Which service would you like to know about? If you're not sure, just tell me what you're shipping and where.",
      suggestions: ["What's the difference between LTL and FTL?", "Can you ship heavy equipment?"],
    },
  },
  {
    key: "website",
    icon: MonitorSmartphone,
    id: {
      title: "Kendala Website",
      greeting: "Maaf ya Kak kalau websitenya bermasalah. Kendalanya di halaman mana, dan muncul tulisan apa?",
      suggestions: ["Halaman lacak tidak terbuka", "Link resi saya error"],
    },
    en: {
      title: "Website Problem",
      greeting: "Sorry about the trouble. Which page is giving you problems, and what message do you see?",
      suggestions: ["The tracking page won't open", "My receipt link shows an error"],
    },
  },
  {
    key: DEFAULT_TOPIC,
    icon: CircleHelp,
    id: {
      title: "Kendala Lainnya",
      greeting: "Halo Kak! Ada yang bisa saya bantu? Ceritakan saja, ya.",
      suggestions: ["Mau bicara dengan tim CS", "Kantor GMS di mana?"],
    },
    en: {
      title: "Something Else",
      greeting: "Hi! What can I help you with?",
      suggestions: ["I'd like to talk to the CS team", "Where is the GMS office?"],
    },
  },
];
