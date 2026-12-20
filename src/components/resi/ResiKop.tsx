import gmsLogoMark from "../../assets/icon-mark.png";

/**
 * Kop eAWB di kiri atas resi, tata letak ala kop kurir: logo di kiri, lalu teks bertumpuk
 * (eAWB, GMS Logistics, nama PT, website). `order-first` menaruhnya di ujung kiri baris header
 * (justify-between) di mana pun ia dirender.
 * Dipakai di ResiDocument (PDF / download / link publik) dan header cetak Detail Resi, supaya sama.
 */
export function ResiKop({ className = "" }: { className?: string }) {
  return (
    <div className={`order-first shrink-0 items-center gap-2.5 ${className}`}>
      <img src={gmsLogoMark} alt="" className="h-14 w-14 shrink-0 object-contain" />
      <div className="flex flex-col text-left leading-tight">
        <p className="text-[9px] font-semibold tracking-[0.2em] text-slate-500">eAWB</p>
        <p className="mt-0.5 whitespace-nowrap text-[19px] font-bold leading-none text-slate-900">GMS Logistics</p>
        <p className="mt-1 whitespace-nowrap text-[11.5px] font-semibold text-slate-600">PT Gangsar Mitra Suatama</p>
        <p className="whitespace-nowrap text-[10px] font-medium text-slate-500">gms-logistics.id</p>
      </div>
    </div>
  );
}
