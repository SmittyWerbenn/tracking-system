import gmsLogoMark from "../../assets/icon-mark.png";
import { useHelpContact } from "../../store/HelpContactContext";

/**
 * Kop eAWB di kiri atas resi, tata letak ala kop kurir: logo di kiri, lalu teks bertumpuk
 * (eAWB, GMS Logistics, nama PT, CS Hotline, website). CS Hotline = "WhatsApp CS" di Konfigurasi > Informasi CS
 * (dari /api/public/settings, jadi juga tampil di link resi publik); baris disembunyikan bila belum diisi. `order-first` menaruhnya di ujung kiri baris header
 * (justify-between) di mana pun ia dirender.
 * Dipakai di ResiDocument (PDF / download / link publik) dan header cetak Detail Resi, supaya sama.
 */
export function ResiKop({ className = "" }: { className?: string }) {
  const { helpPhoneDisplay } = useHelpContact();
  const hotline = helpPhoneDisplay.trim();
  return (
    <div className={`order-first shrink-0 items-center gap-3 ${className}`}>
      <img src={gmsLogoMark} alt="" className="h-16 w-16 shrink-0 object-contain" />
      {/* Baris diberi jarak supaya tidak mepet. */}
      <div className="flex flex-col text-left">
        <p className="text-[9px] font-semibold leading-none tracking-[0.2em] text-slate-500">eAWB</p>
        <p className="mt-1.5 whitespace-nowrap text-[19px] font-bold leading-none text-slate-900">GMS Logistics</p>
        <p className="mt-2 whitespace-nowrap text-[11.5px] font-semibold leading-none text-slate-600">PT Gangsar Mitra Suatama</p>
        {hotline && (
          <p className="mt-1.5 whitespace-nowrap text-[10px] font-medium leading-none text-slate-600">CS Hotline: {hotline}</p>
        )}
        <p className="mt-1.5 whitespace-nowrap text-[10px] font-medium leading-none text-slate-500">gms-logistics.id</p>
      </div>
    </div>
  );
}
