import type { SupportedLanguage } from './exchangeRates';

export interface BookingCopy {
  // Unified 4-step bar
  steps: {
    step1: string;
    step2: string;
    step3: string;
    step4: string;
    stepOf4: (current: number) => string;
  };
  // Calendar & date formatting
  months: readonly string[];
  weekdaysShort: readonly string[];
  weekdaysFull: readonly string[];
  // Configurator (Step 1)
  step1SectionTitle: string;
  step1SectionSubtitlePrivate: string;
  step1SectionSubtitleShared: string;
  selectDateLabel: string;
  notSelected: string;
  prevMonth: string;
  nextMonth: string;
  legendAvailable: string;
  legendSelected: string;
  legendSeasonal: string;
  legendFull: string;
  legendClosed: string;
  selectedBadge: string;
  chooseBadge: string;
  fullBadge: string;
  closedDateLabel: string;
  soldOutDateLabel: string;
  seatsRemaining: (remaining: number, total: number) => string;
  availabilityRemaining: (remaining: number, unit: 'seat' | 'slot') => string;
  participantSectionTitle: string;
  participantSectionHint: string;
  wniTitle: string;
  wniSubtitle: string;
  wnaTitle: string;
  wnaSubtitle: string;
  activeBadge: string;
  inactiveSwitchHint: string;
  wniRateAvailable: string;
  wnaRateAvailable: string;
  priceUnavailable: string;
  publishedUnavailable: string;
  perPerson: string;
  totalWni: string;
  totalWna: string;
  decreaseWni: string;
  increaseWni: string;
  decreaseWna: string;
  increaseWna: string;
  wnaChannelLabel: string;
  wnaChannelIntl: string;
  wnaChannelChina: string;
  chooseVehicleTitle: string;
  chooseVehicleHint: (pax: number, category: string, count: number) => string;
  vehicleCapacity: (min: number, max: number) => string;
  maxBatchRemaining: (seats: number) => string;
  summaryTitle: string;
  summarySubtitle: string;
  summaryDate: string;
  summaryRemaining: string;
  summaryCategory: string;
  summaryTotalParticipants: string;
  summaryVehicle: string;
  summaryVehicleUnselected: string;
  summaryPriceStatus: string;
  summaryCalculating: string;
  summaryRateLoadError: string;
  summaryWaitingVehicle: string;
  summaryUnpublished: string;
  summaryCategoryUnavailable: string;
  summaryAvailable: string;
  summaryTotalBooking: string;
  summarySelectVehiclePrompt: string;
  summarySelectDateFirst: string;
  summarySelectGuestFirst: string;
  summaryDateBlocked: string;
  summarySeasonalActive: (label: string) => string;
  summaryWeekendSurcharge: (label: string, pct: number) => string;
  summaryServerVerifyNote: string;
  startWni: string;
  startWna: string;
  paxUnit: string;
  proceedToStep2: string;
  switchModalTitle: string;
  switchModalBody: (from: string, to: string, count: number) => string;
  switchModalCancel: string;
  switchModalConfirm: (to: string) => string;
  // Sticky bar
  stickyTourSummary: string;
  stickyClose: string;
  // Booking Form (Steps 2, 3, 4)
  backToStep1: string;
  serverVerifiedBadge: string;
  step2Title: string;
  step2Subtitle: string;
  fullNameLabel: string;
  fullNamePlaceholder: string;
  fullNamePlaceholderChina: string;
  englishNameLabel: string;
  englishNamePlaceholder: string;
  weChatLabel: string;
  weChatPlaceholder: string;
  redIdLabel: string;
  redIdPlaceholder: string;
  cityLabel: string;
  cityPlaceholderId: string;
  cityPlaceholderIntl: string;
  whatsappLabel: string;
  emailLabel: string;
  emailPlaceholder: string;
  continueToStep3: string;
  step3Title: string;
  step3Subtitle: string;
  pickupLabel: string;
  pickupPlaceholder: string;
  flightLabel: string;
  flightPlaceholder: string;
  notesLabel: string;
  notesPlaceholder: string;
  lockedConfigTitle: string;
  lockedConfigHint: string;
  editInStep1Button: string;
  companionsTitle: (count: number) => string;
  companionPlaceholder: (num: number) => string;
  backButton: string;
  continueToStep4: string;
  step4Title: string;
  step4Subtitle: string;
  reviewTourName: string;
  reviewBooker: string;
  reviewContact: string;
  reviewPickup: string;
  reviewFlight: string;
  reviewNotes: string;
  reviewDate: string;
  reviewParticipants: string;
  reviewVehicle: string;
  reviewCompanions: string;
  reviewPricePerPerson: string;
  reviewBaseTotal: string;
  reviewCurrencySelected: string;
  reviewExchangeRateUsed: string;
  reviewPromoDiscount: string;
  reviewFinalTotal: string;
  reviewSettlementNote: string;
  editDetailsButton: string;
  confirmBookingButton: string;
  savingBooking: string;
  // Validation messages
  errRequiredBookerFields: string;
  errInvalidEmail: string;
  errRequiredChinaFields: string;
  errRequiredWhatsapp: string;
  errRequiredPickup: string;
  errInvalidPricing: string;
  errRequiredCompanions: string;
  errVehicleRequired: string;
  errPriceChangedTitle: string;
  errPriceChangedAccept: string;
  errSaveFailed: string;
  // Post-submit Payment Summary
  awaitingPayment: string;
  paymentSummaryTitle: string;
  bookingCodeLabel: string;
  packageLabel: string;
  leadGuestLabel: string;
  packageTotalLabel: string;
  promoDiscountLabel: string;
  uniqueCodeLabel: string;
  totalPayableLabel: string;
  payButtonLabel: (idrFormatted: string) => string;
  connectingPayment: string;
  checkStatusLater: string;
  // Tour Detail sections
  tourDetailHeadingHighlights: string;
  tourDetailHeadingOverview: string;
  tourDetailHeadingItinerary: string;
  tourDetailHeadingIncluded: string;
  tourDetailHeadingExcluded: string;
  tourDetailHeadingBring: string;
  tourDetailHeadingFaq: string;
  tourDetailDayLabel: (num: number) => string;
  rateUnavailableBanner: (currency: string) => string;
}

const COPY_ID: BookingCopy = {
  steps: {
    step1: 'Tanggal & Peserta',
    step2: 'Data Pemesan',
    step3: 'Lokasi Penjemputan',
    step4: 'Konfirmasi Booking',
    stepOf4: (n) => `Langkah ${n} dari 4`,
  },
  months: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
  weekdaysShort: ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'],
  weekdaysFull: ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'],
  step1SectionTitle: 'Pilih Tanggal Keberangkatan',
  step1SectionSubtitlePrivate: 'Tentukan tanggal perjalanan yang Anda inginkan untuk paket private tour ini.',
  step1SectionSubtitleShared: 'Pilih jadwal keberangkatan open trip yang masih tersedia.',
  selectDateLabel: 'Pilih Tanggal',
  notSelected: 'Belum dipilih',
  prevMonth: 'Bulan sebelumnya',
  nextMonth: 'Bulan berikutnya',
  legendAvailable: 'Tersedia',
  legendSelected: 'Dipilih',
  legendSeasonal: 'High Season',
  legendFull: 'Penuh',
  legendClosed: 'Tutup',
  selectedBadge: 'Dipilih',
  chooseBadge: 'Pilih',
  fullBadge: 'Penuh',
  closedDateLabel: 'Tanggal Ditutup',
  soldOutDateLabel: 'Kuota Penuh (Sold Out)',
  seatsRemaining: (rem, tot) => `Sisa ${rem} dari ${tot} kursi`,
  availabilityRemaining: (rem, unit) => `${rem} ${unit === 'seat' ? 'kursi' : 'slot booking'} tersisa`,
  participantSectionTitle: 'Pilih Kategori & Jumlah Peserta',
  participantSectionHint: 'Pilih satu kategori peserta (WNI atau WNA), tentukan jumlah orang, dan pilih kendaraan bila tersedia. Harga dikunci sebagai dasar pemesanan.',
  wniTitle: 'WNI (Domestik)',
  wniSubtitle: 'Warga Negara Indonesia',
  wnaTitle: 'WNA (Mancanegara)',
  wnaSubtitle: 'Wisatawan Internasional',
  activeBadge: 'Aktif',
  inactiveSwitchHint: 'Nonaktif — klik kartu untuk beralih',
  wniRateAvailable: 'Tarif WNI tersedia',
  wnaRateAvailable: 'Tarif WNA tersedia',
  priceUnavailable: 'Tarif belum tersedia',
  publishedUnavailable: 'Harga paket ini belum dipublikasikan. Silakan hubungi tim kami.',
  perPerson: '/orang',
  totalWni: 'Total WNI',
  totalWna: 'Total WNA',
  decreaseWni: 'Kurangi peserta WNI',
  increaseWni: 'Tambah peserta WNI',
  decreaseWna: 'Kurangi peserta WNA',
  increaseWna: 'Tambah peserta WNA',
  wnaChannelLabel: 'Asal / kanal komunikasi peserta WNA:',
  wnaChannelIntl: 'Internasional (WhatsApp)',
  wnaChannelChina: 'China (WeChat / RED)',
  chooseVehicleTitle: 'Pilih Kendaraan',
  chooseVehicleHint: (pax, cat, count) => `Untuk ${pax} peserta (${cat}), tersedia ${count} pilihan armada. Pilih kendaraan yang diinginkan untuk menampilkan harga final.`,
  vehicleCapacity: (min, max) => `Kapasitas ${min}–${max} peserta`,
  maxBatchRemaining: (seats) => `Maksimal ${seats} peserta tersisa pada jadwal batch ini.`,
  summaryTitle: 'Ringkasan Booking',
  summarySubtitle: 'Harga resmi sesuai konfigurasi aktif saat ini.',
  summaryDate: 'Tanggal',
  summaryRemaining: 'Sisa Ketersediaan',
  summaryCategory: 'Kategori Peserta',
  summaryTotalParticipants: 'Total Peserta',
  summaryVehicle: 'Kendaraan',
  summaryVehicleUnselected: 'Belum dipilih',
  summaryPriceStatus: 'Status Harga',
  summaryCalculating: 'Menghitung...',
  summaryRateLoadError: 'Gagal memuat tarif',
  summaryWaitingVehicle: 'Menunggu pilihan kendaraan',
  summaryUnpublished: 'Belum dipublikasikan',
  summaryCategoryUnavailable: 'Kategori belum tersedia',
  summaryAvailable: 'Tersedia',
  summaryTotalBooking: 'Total Booking',
  summarySelectVehiclePrompt: 'Pilih kendaraan yang diinginkan pada bagian Pilih Kendaraan untuk menghitung harga final dan melanjutkan pemesanan.',
  summarySelectDateFirst: 'Silakan pilih tanggal keberangkatan terlebih dahulu.',
  summarySelectGuestFirst: 'Tambahkan minimal 1 peserta untuk melihat harga resmi.',
  summaryDateBlocked: 'Tanggal ini sudah penuh (Sold Out) atau ditutup. Silakan pilih tanggal lain.',
  summarySeasonalActive: (label) => `Tarif musim aktif: ${label} (harga final untuk tanggal pilihan).`,
  summaryWeekendSurcharge: (label, pct) => `Termasuk penyesuaian ${label} (${pct}%).`,
  summaryServerVerifyNote: 'Harga final akan diverifikasi ulang oleh server saat pesanan dibuat.',
  startWni: 'Mulai WNI',
  startWna: 'Mulai WNA',
  paxUnit: 'orang',
  proceedToStep2: 'Lanjut ke Data Pemesan',
  switchModalTitle: 'Ganti Kategori Peserta?',
  switchModalBody: (from, to, count) => `Perubahan kategori dari ${from} ke ${to} akan mengatur ulang jumlah peserta ${from} (${count} orang) menjadi 0.`,
  switchModalCancel: 'Batal',
  switchModalConfirm: (to) => `Ya, Ganti ke ${to}`,
  stickyTourSummary: 'Ringkasan Tour',
  stickyClose: 'Tutup ringkasan',
  backToStep1: 'Ubah Tanggal / Peserta (Step 1)',
  serverVerifiedBadge: 'Harga diverifikasi otomatis oleh server',
  step2Title: '2. Data Pemesan Utama',
  step2Subtitle: 'Digunakan untuk penerbitan invoice, e-voucher, dan koordinasi penjemputan.',
  fullNameLabel: 'Nama Lengkap',
  fullNamePlaceholder: 'Sesuai KTP / Paspor',
  fullNamePlaceholderChina: 'Sesuai paspor / Hanzi',
  englishNameLabel: 'Nama Latin / Pinyin',
  englishNamePlaceholder: 'Contoh: BUDI SANTOSO',
  weChatLabel: 'WeChat ID',
  weChatPlaceholder: 'ID WeChat aktif',
  redIdLabel: 'XiaoHongShu ID (Red ID)',
  redIdPlaceholder: 'ID XiaoHongShu aktif',
  cityLabel: 'Kota / Negara Domisili',
  cityPlaceholderId: 'Contoh: Surabaya',
  cityPlaceholderIntl: 'Contoh: Singapore / Paris',
  whatsappLabel: 'No. WhatsApp Aktif',
  emailLabel: 'Alamat Email',
  emailPlaceholder: 'nama@email.com',
  continueToStep3: 'Lanjut ke Lokasi Penjemputan',
  step3Title: '3. Lokasi Penjemputan',
  step3Subtitle: 'Isi alamat hotel, bandara, atau lokasi penjemputan Anda. Jumlah peserta dan harga terkunci dari Step 1.',
  pickupLabel: 'Lokasi Penjemputan',
  pickupPlaceholder: 'Contoh: Hotel Santika Malang / Bandara Juanda T2',
  flightLabel: 'Nomor Penerbangan (Opsional)',
  flightPlaceholder: 'Contoh: GA412',
  notesLabel: 'Catatan Khusus (Opsional)',
  notesPlaceholder: 'Preferensi makanan, kursi bayi, dll.',
  lockedConfigTitle: 'Ringkasan Tanggal & Peserta (Terkunci dari Step 1)',
  lockedConfigHint: 'Untuk mengubah kategori, jumlah peserta, tanggal, atau kendaraan, kembali ke Step 1 agar harga dihitung ulang secara keseluruhan.',
  editInStep1Button: 'Ubah Peserta di Step 1',
  companionsTitle: (count) => `Nama Peserta Pendamping (${count} orang)`,
  companionPlaceholder: (num) => `Nama lengkap peserta #${num}`,
  backButton: 'Kembali',
  continueToStep4: 'Lanjut ke Konfirmasi Booking',
  step4Title: '4. Konfirmasi Booking',
  step4Subtitle: 'Periksa kembali seluruh detail pesanan sebelum mengonfirmasi dan melanjutkan pembayaran.',
  reviewTourName: 'Nama Tour',
  reviewBooker: 'Data Pemesan',
  reviewContact: 'Kontak',
  reviewPickup: 'Lokasi Penjemputan',
  reviewFlight: 'Nomor Penerbangan',
  reviewNotes: 'Catatan Khusus',
  reviewDate: 'Tanggal Perjalanan',
  reviewParticipants: 'Kategori & Jumlah Peserta',
  reviewVehicle: 'Kendaraan Dipilih',
  reviewCompanions: 'Peserta Pendamping',
  reviewPricePerPerson: 'Harga per Orang',
  reviewBaseTotal: 'Total Harga Paket',
  reviewCurrencySelected: 'Mata Uang Dipilih',
  reviewExchangeRateUsed: 'Kurs Digunakan',
  reviewPromoDiscount: 'Diskon Promo',
  reviewFinalTotal: 'Total Harga',
  reviewSettlementNote: 'Harga dasar disimpan dalam IDR dan dikonversi langsung menggunakan kurs resmi aktif saat booking dibuat.',
  editDetailsButton: 'Ubah Data',
  confirmBookingButton: 'Konfirmasi & Lanjut Pembayaran',
  savingBooking: 'Menyimpan Pesanan...',
  errRequiredBookerFields: 'Harap lengkapi Nama Lengkap, Nama Latin/Pinyin, Kota/Negara, dan Email.',
  errInvalidEmail: 'Format alamat email tidak valid.',
  errRequiredChinaFields: 'Untuk peserta WNA China, harap lengkapi ID WeChat dan ID XiaoHongShu.',
  errRequiredWhatsapp: 'Harap lengkapi Nomor WhatsApp aktif dengan kode negara.',
  errRequiredPickup: 'Harap isi lokasi penjemputan (Hotel / Villa / Stasiun / Bandara).',
  errInvalidPricing: 'Pastikan minimal 1 peserta dengan tarif resmi yang tersedia sudah dipilih di Step 1.',
  errRequiredCompanions: 'Harap isi nama lengkap seluruh peserta pendamping.',
  errVehicleRequired: 'Silakan pilih kendaraan terlebih dahulu pada Step 1 untuk jumlah peserta ini.',
  errPriceChangedTitle: 'Harga Paket Diperbarui',
  errPriceChangedAccept: 'Setuju & Lanjutkan dengan Harga Terbaru',
  errSaveFailed: 'Gagal menyimpan pemesanan. Silakan periksa kembali data dan koneksi Anda.',
  awaitingPayment: 'Menunggu Pembayaran',
  paymentSummaryTitle: 'Ringkasan Pembayaran',
  bookingCodeLabel: 'Kode Booking',
  packageLabel: 'Paket',
  leadGuestLabel: 'Tamu Utama',
  packageTotalLabel: 'Total Harga Paket',
  promoDiscountLabel: 'Diskon Promo',
  uniqueCodeLabel: 'Kode Unik Verifikasi',
  totalPayableLabel: 'Total Bayar',
  payButtonLabel: (idr) => `Bayar ${idr}`,
  connectingPayment: 'Menghubungkan ke Pembayaran...',
  checkStatusLater: 'Cek status pemesanan nanti',
  tourDetailHeadingHighlights: 'Keunggulan Tour',
  tourDetailHeadingOverview: 'Deskripsi Tour',
  tourDetailHeadingItinerary: 'Rencana Perjalanan (Itinerary)',
  tourDetailHeadingIncluded: 'Termasuk',
  tourDetailHeadingExcluded: 'Tidak Termasuk',
  tourDetailHeadingBring: 'Perlengkapan yang Disarankan',
  tourDetailHeadingFaq: 'Pertanyaan Umum (FAQ)',
  tourDetailDayLabel: (num) => `Hari ${num}`,
  rateUnavailableBanner: (curr) => `Kurs ${curr} sedang tidak tersedia. Harga ditampilkan dalam mata uang dasar IDR hingga kurs diperbarui.`,
};

const COPY_EN: BookingCopy = {
  steps: {
    step1: 'Date & Guests',
    step2: 'Booker Details',
    step3: 'Pickup Location',
    step4: 'Booking Confirmation',
    stepOf4: (n) => `Step ${n} of 4`,
  },
  months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  weekdaysShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  weekdaysFull: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  step1SectionTitle: 'Select Travel Date',
  step1SectionSubtitlePrivate: 'Choose your preferred travel date for this private tour.',
  step1SectionSubtitleShared: 'Choose an available open trip departure schedule.',
  selectDateLabel: 'Select Date',
  notSelected: 'Not selected',
  prevMonth: 'Previous month',
  nextMonth: 'Next month',
  legendAvailable: 'Available',
  legendSelected: 'Selected',
  legendSeasonal: 'High Season',
  legendFull: 'Full',
  legendClosed: 'Closed',
  selectedBadge: 'Selected',
  chooseBadge: 'Select',
  fullBadge: 'Full',
  closedDateLabel: 'Date Closed',
  soldOutDateLabel: 'Sold Out',
  seatsRemaining: (rem, tot) => `${rem} of ${tot} seats left`,
  availabilityRemaining: (rem, unit) => `${rem} ${unit === 'seat' ? 'seats' : 'booking slots'} left`,
  participantSectionTitle: 'Select Guest Category & Count',
  participantSectionHint: 'Choose one guest category (WNI or WNA), set the number of travelers, and choose a vehicle if options are available. Pricing is locked here for your booking.',
  wniTitle: 'WNI (Indonesian Domestic)',
  wniSubtitle: 'Indonesian Citizens',
  wnaTitle: 'WNA (International)',
  wnaSubtitle: 'Foreign Travelers',
  activeBadge: 'Active',
  inactiveSwitchHint: 'Inactive — click card to switch',
  wniRateAvailable: 'WNI rate available',
  wnaRateAvailable: 'WNA rate available',
  priceUnavailable: 'Rate unavailable',
  publishedUnavailable: 'Pricing for this tour has not been published yet. Please contact our team.',
  perPerson: '/person',
  totalWni: 'WNI Subtotal',
  totalWna: 'WNA Subtotal',
  decreaseWni: 'Decrease WNI guests',
  increaseWni: 'Increase WNI guests',
  decreaseWna: 'Decrease WNA guests',
  increaseWna: 'Increase WNA guests',
  wnaChannelLabel: 'International guest contact channel:',
  wnaChannelIntl: 'International (WhatsApp)',
  wnaChannelChina: 'China (WeChat / RED)',
  chooseVehicleTitle: 'Select Vehicle',
  chooseVehicleHint: (pax, cat, count) => `For ${pax} guests (${cat}), ${count} vehicle options are available. Select your preferred vehicle to lock the final price.`,
  vehicleCapacity: (min, max) => `Capacity ${min}–${max} guests`,
  maxBatchRemaining: (seats) => `Up to ${seats} seats remaining on this departure batch.`,
  summaryTitle: 'Booking Summary',
  summarySubtitle: 'Official price based on your current selection.',
  summaryDate: 'Date',
  summaryRemaining: 'Remaining Availability',
  summaryCategory: 'Guest Category',
  summaryTotalParticipants: 'Total Guests',
  summaryVehicle: 'Vehicle',
  summaryVehicleUnselected: 'Not selected',
  summaryPriceStatus: 'Rate Status',
  summaryCalculating: 'Calculating...',
  summaryRateLoadError: 'Failed to load rates',
  summaryWaitingVehicle: 'Waiting for vehicle selection',
  summaryUnpublished: 'Not published',
  summaryCategoryUnavailable: 'Category unavailable',
  summaryAvailable: 'Available',
  summaryTotalBooking: 'Total Booking',
  summarySelectVehiclePrompt: 'Please choose your preferred vehicle in the Select Vehicle section to calculate the final price and proceed.',
  summarySelectDateFirst: 'Please select a travel date first.',
  summarySelectGuestFirst: 'Add at least 1 guest to calculate the official price.',
  summaryDateBlocked: 'This date is sold out or closed. Please choose another date.',
  summarySeasonalActive: (label) => `Seasonal rate active: ${label} (final price for selected date).`,
  summaryWeekendSurcharge: (label, pct) => `Includes ${label} adjustment (${pct}%).`,
  summaryServerVerifyNote: 'Final price will be re-verified by our server when the booking is created.',
  startWni: 'From (WNI)',
  startWna: 'From (WNA)',
  paxUnit: 'guests',
  proceedToStep2: 'Continue to Booker Details',
  switchModalTitle: 'Switch Guest Category?',
  switchModalBody: (from, to, count) => `Switching from ${from} to ${to} will reset the ${from} guest count (${count}) to 0.`,
  switchModalCancel: 'Cancel',
  switchModalConfirm: (to) => `Yes, Switch to ${to}`,
  stickyTourSummary: 'Tour Summary',
  stickyClose: 'Close summary',
  backToStep1: 'Edit Date / Guests (Step 1)',
  serverVerifiedBadge: 'Prices verified automatically by server',
  step2Title: '2. Lead Booker Details',
  step2Subtitle: 'Used to issue your invoice, e-voucher, and coordinate pickup.',
  fullNameLabel: 'Full Name',
  fullNamePlaceholder: 'As shown on ID / Passport',
  fullNamePlaceholderChina: 'As shown on passport / Chinese name',
  englishNameLabel: 'English Name / Pinyin',
  englishNamePlaceholder: 'Example: JOHN SMITH',
  weChatLabel: 'WeChat ID',
  weChatPlaceholder: 'Active WeChat ID',
  redIdLabel: 'XiaoHongShu ID (Red ID)',
  redIdPlaceholder: 'Active XiaoHongShu ID',
  cityLabel: 'City / Country of Residence',
  cityPlaceholderId: 'Example: Jakarta',
  cityPlaceholderIntl: 'Example: Singapore / London',
  whatsappLabel: 'Active WhatsApp Number',
  emailLabel: 'Email Address',
  emailPlaceholder: 'name@email.com',
  continueToStep3: 'Continue to Pickup Location',
  step3Title: '3. Pickup Location',
  step3Subtitle: 'Enter your hotel, airport, or pickup address. Guest count and pricing remain locked from Step 1.',
  pickupLabel: 'Pickup Location',
  pickupPlaceholder: 'Example: Santika Hotel Malang / Juanda Airport T2',
  flightLabel: 'Flight Number (Optional)',
  flightPlaceholder: 'Example: GA412',
  notesLabel: 'Special Requests (Optional)',
  notesPlaceholder: 'Dietary notes, child seat, etc.',
  lockedConfigTitle: 'Date & Guest Summary (Locked from Step 1)',
  lockedConfigHint: 'To change guest category, participant count, travel date, or vehicle, return to Step 1 so the entire price is recalculated.',
  editInStep1Button: 'Edit Guests in Step 1',
  companionsTitle: (count) => `Companion Guest Names (${count})`,
  companionPlaceholder: (num) => `Full name of guest #${num}`,
  backButton: 'Back',
  continueToStep4: 'Continue to Confirmation',
  step4Title: '4. Booking Confirmation',
  step4Subtitle: 'Please review all booking details before confirming and proceeding to payment.',
  reviewTourName: 'Tour Name',
  reviewBooker: 'Lead Booker',
  reviewContact: 'Contact',
  reviewPickup: 'Pickup Location',
  reviewFlight: 'Flight Number',
  reviewNotes: 'Special Requests',
  reviewDate: 'Travel Date',
  reviewParticipants: 'Category & Guests',
  reviewVehicle: 'Selected Vehicle',
  reviewCompanions: 'Companions',
  reviewPricePerPerson: 'Price per Person',
  reviewBaseTotal: 'Package Total',
  reviewCurrencySelected: 'Selected Currency',
  reviewExchangeRateUsed: 'Exchange Rate Used',
  reviewPromoDiscount: 'Promo Discount',
  reviewFinalTotal: 'Total Price',
  reviewSettlementNote: 'Base pricing is calculated in IDR and converted directly using the active official exchange rate snapshot.',
  editDetailsButton: 'Edit Details',
  confirmBookingButton: 'Confirm & Proceed to Payment',
  savingBooking: 'Saving Booking...',
  errRequiredBookerFields: 'Please fill in Full Name, English Name, City/Country, and Email.',
  errInvalidEmail: 'Please enter a valid email address.',
  errRequiredChinaFields: 'For China travelers, please provide both WeChat ID and XiaoHongShu ID.',
  errRequiredWhatsapp: 'Please enter an active WhatsApp number with country code.',
  errRequiredPickup: 'Please enter a pickup location (Hotel / Villa / Station / Airport).',
  errInvalidPricing: 'Please ensure at least 1 guest with an available official rate is selected in Step 1.',
  errRequiredCompanions: 'Please enter full names for all companion guests.',
  errVehicleRequired: 'Please select a vehicle in Step 1 for this group size.',
  errPriceChangedTitle: 'Tour Price Updated',
  errPriceChangedAccept: 'Accept & Continue with Updated Price',
  errSaveFailed: 'Failed to save booking. Please check your details and try again.',
  awaitingPayment: 'Awaiting Payment',
  paymentSummaryTitle: 'Payment Summary',
  bookingCodeLabel: 'Booking Code',
  packageLabel: 'Package',
  leadGuestLabel: 'Lead Guest',
  packageTotalLabel: 'Package Total',
  promoDiscountLabel: 'Promo Discount',
  uniqueCodeLabel: 'Unique Verification Code',
  totalPayableLabel: 'Total Payable',
  payButtonLabel: (idr) => `Pay ${idr}`,
  connectingPayment: 'Connecting to Payment Gateway...',
  checkStatusLater: 'Check booking status later',
  tourDetailHeadingHighlights: 'Tour Highlights',
  tourDetailHeadingOverview: 'Tour Overview',
  tourDetailHeadingItinerary: 'Itinerary',
  tourDetailHeadingIncluded: 'Included',
  tourDetailHeadingExcluded: 'Excluded',
  tourDetailHeadingBring: 'What to Bring',
  tourDetailHeadingFaq: 'Frequently Asked Questions',
  tourDetailDayLabel: (num) => `Day ${num}`,
  rateUnavailableBanner: (curr) => `${curr} exchange rate is currently unavailable. Prices are shown in base IDR until rates are updated.`,
};

const COPY_ZH: BookingCopy = {
  steps: {
    step1: '日期与人数',
    step2: '预订人信息',
    step3: '接送地点',
    step4: '确认预订',
    stepOf4: (n) => `第 ${n} 步（共 4 步）`,
  },
  months: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
  weekdaysShort: ['日', '一', '二', '三', '四', '五', '六'],
  weekdaysFull: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'],
  step1SectionTitle: '选择出行日期',
  step1SectionSubtitlePrivate: '请选择本私人定制行程的出行日期。',
  step1SectionSubtitleShared: '请选择当前可预订的拼团出发日期。',
  selectDateLabel: '选择日期',
  notSelected: '未选择',
  prevMonth: '上个月',
  nextMonth: '下个月',
  legendAvailable: '可预订',
  legendSelected: '已选择',
  legendSeasonal: '旺季价格',
  legendFull: '已满',
  legendClosed: '关闭',
  selectedBadge: '已选',
  chooseBadge: '选择',
  fullBadge: '已满',
  closedDateLabel: '该日期已关闭',
  soldOutDateLabel: '名额已满 (Sold Out)',
  seatsRemaining: (rem, tot) => `剩余 ${rem} / ${tot} 个名额`,
  availabilityRemaining: (rem, unit) => `剩余 ${rem} 个${unit === 'seat' ? '名额' : '预订名额'}`,
  participantSectionTitle: '选择游客类别与人数',
  participantSectionHint: '请选择一种游客类别（印尼居民 WNI 或外籍游客 WNA）、人数及可选车型。价格将在此步骤锁定。',
  wniTitle: 'WNI（印尼国内游客）',
  wniSubtitle: '印尼公民 / 持有KITAS',
  wnaTitle: 'WNA（国际/外籍游客）',
  wnaSubtitle: '中国及海外游客',
  activeBadge: '已选',
  inactiveSwitchHint: '未启用 — 点击卡片切换',
  wniRateAvailable: 'WNI 价格可用',
  wnaRateAvailable: 'WNA 价格可用',
  priceUnavailable: '暂未提供价格',
  publishedUnavailable: '该行程价格尚未发布，请联系我们的客服团队。',
  perPerson: '/人',
  totalWni: 'WNI 小计',
  totalWna: 'WNA 小计',
  decreaseWni: '减少 WNI 人数',
  increaseWni: '增加 WNI 人数',
  decreaseWna: '减少 WNA 人数',
  increaseWna: '增加 WNA 人数',
  wnaChannelLabel: '外籍游客联系渠道：',
  wnaChannelIntl: '国际 (WhatsApp)',
  wnaChannelChina: '中国游客 (微信 / 小红书)',
  chooseVehicleTitle: '选择车辆',
  chooseVehicleHint: (pax, cat, count) => `${pax} 位游客（${cat}）共有 ${count} 种车型可选。请选择车型以锁定最终价格。`,
  vehicleCapacity: (min, max) => `核载 ${min}–${max} 人`,
  maxBatchRemaining: (seats) => `当前批次最多剩余 ${seats} 个名额。`,
  summaryTitle: '预订摘要',
  summarySubtitle: '基于当前所选配置的官方报价。',
  summaryDate: '出发日期',
  summaryRemaining: '剩余库存',
  summaryCategory: '游客类别',
  summaryTotalParticipants: '总人数',
  summaryVehicle: '所选车辆',
  summaryVehicleUnselected: '未选择',
  summaryPriceStatus: '价格状态',
  summaryCalculating: '计算中...',
  summaryRateLoadError: '无法加载价格',
  summaryWaitingVehicle: '请先选择车辆',
  summaryUnpublished: '尚未发布',
  summaryCategoryUnavailable: '该类别暂不可用',
  summaryAvailable: '可预订',
  summaryTotalBooking: '预订总价',
  summarySelectVehiclePrompt: '请在“选择车辆”区域选择所需车型以计算最终价格并继续预订。',
  summarySelectDateFirst: '请先选择出行日期。',
  summarySelectGuestFirst: '请至少添加 1 位游客以查看官方价格。',
  summaryDateBlocked: '该日期已满或已关闭，请选择其他日期。',
  summarySeasonalActive: (label) => `当前适用季节价格：${label}（所选日期最终价格）。`,
  summaryWeekendSurcharge: (label, pct) => `含${label}调整（+${pct}%）。`,
  summaryServerVerifyNote: '提交预订时，服务器将再次校验最终价格。',
  startWni: 'WNI 起价',
  startWna: 'WNA 起价',
  paxUnit: '人',
  proceedToStep2: '继续填写预订人信息',
  switchModalTitle: '确认切换游客类别？',
  switchModalBody: (from, to, count) => `从 ${from} 切换至 ${to} 将会把已选 ${from} 人数（${count} 人）清零。`,
  switchModalCancel: '取消',
  switchModalConfirm: (to) => `确认切换为 ${to}`,
  stickyTourSummary: '行程摘要',
  stickyClose: '关闭摘要',
  backToStep1: '返回修改日期/人数 (第1步)',
  serverVerifiedBadge: '价格由服务器自动校验',
  step2Title: '2. 主要预订人信息',
  step2Subtitle: '用于开具发票、电子确认单及接送协调。',
  fullNameLabel: '姓名',
  fullNamePlaceholder: '请与身份证/护照一致',
  fullNamePlaceholderChina: '中文姓名 / 护照姓名',
  englishNameLabel: '英文名 / 拼音',
  englishNamePlaceholder: '例如：ZHANG SAN',
  weChatLabel: '微信号 (WeChat ID)',
  weChatPlaceholder: '请输入有效微信号',
  redIdLabel: '小红书号 (Red ID)',
  redIdPlaceholder: '请输入有效小红书号',
  cityLabel: '所在城市 / 国家',
  cityPlaceholderId: '例如：雅加达',
  cityPlaceholderIntl: '例如：上海 / 新加坡',
  whatsappLabel: 'WhatsApp 号码',
  emailLabel: '电子邮箱',
  emailPlaceholder: 'name@email.com',
  continueToStep3: '继续填写接送地点',
  step3Title: '3. 接送地点',
  step3Subtitle: '请填写酒店、机场或其他接送地址。游客人数与价格已从第 1 步锁定。',
  pickupLabel: '接送地点',
  pickupPlaceholder: '例如：玛琅 Santika 酒店 / 泗水朱安达机场 T2',
  flightLabel: '航班号（选填）',
  flightPlaceholder: '例如：GA412',
  notesLabel: '特殊需求（选填）',
  notesPlaceholder: '饮食偏好、儿童座椅等',
  lockedConfigTitle: '已锁定的日期与人数信息（来自第 1 步）',
  lockedConfigHint: '如需修改游客类别、人数、出发日期或车辆，请返回第 1 步重新计算总价。',
  editInStep1Button: '返回第 1 步修改人数',
  companionsTitle: (count) => `同行游客姓名（共 ${count} 人）`,
  companionPlaceholder: (num) => `第 ${num} 位游客姓名`,
  backButton: '返回上一步',
  continueToStep4: '继续确认预订',
  step4Title: '4. 确认预订',
  step4Subtitle: '请在确认预订并前往支付前仔细核对全部行程信息。',
  reviewTourName: '行程名称',
  reviewBooker: '预订人',
  reviewContact: '联系方式',
  reviewPickup: '接送地点',
  reviewFlight: '航班号',
  reviewNotes: '特殊需求',
  reviewDate: '出行日期',
  reviewParticipants: '游客类别与人数',
  reviewVehicle: '所选车辆',
  reviewCompanions: '同行游客',
  reviewPricePerPerson: '人均价格',
  reviewBaseTotal: '行程总价',
  reviewCurrencySelected: '所选货币',
  reviewExchangeRateUsed: '使用汇率',
  reviewPromoDiscount: '优惠券折扣',
  reviewFinalTotal: '应付总价',
  reviewSettlementNote: '基础价格以印尼盾 (IDR) 计算，并按预订时的官方汇率快照直接换算显示。',
  editDetailsButton: '修改信息',
  confirmBookingButton: '确认预订并去支付',
  savingBooking: '正在保存预订...',
  errRequiredBookerFields: '请填写完整姓名、英文名/拼音、所在城市/国家及电子邮箱。',
  errInvalidEmail: '电子邮箱格式不正确。',
  errRequiredChinaFields: '中国游客请务必填写微信号 (WeChat ID) 与小红书号 (Red ID)。',
  errRequiredWhatsapp: '请填写带国家区号的有效 WhatsApp 号码。',
  errRequiredPickup: '请填写接送地点（酒店 / 别墅 / 车站 / 机场）。',
  errInvalidPricing: '请确保已在第 1 步至少选择 1 位有效游客。',
  errRequiredCompanions: '请填写所有同行游客的姓名。',
  errVehicleRequired: '请返回第 1 步为当前人数选择车辆。',
  errPriceChangedTitle: '行程价格已更新',
  errPriceChangedAccept: '同意并按最新价格继续',
  errSaveFailed: '保存预订失败，请检查填写内容和网络连接。',
  awaitingPayment: '等待付款',
  paymentSummaryTitle: '付款摘要',
  bookingCodeLabel: '预订编号',
  packageLabel: '行程套餐',
  leadGuestLabel: '主要游客',
  packageTotalLabel: '行程总价',
  promoDiscountLabel: '优惠折扣',
  uniqueCodeLabel: '唯一校验码',
  totalPayableLabel: '实付总额',
  payButtonLabel: (idr) => `支付 ${idr}`,
  connectingPayment: '正在连接支付网关...',
  checkStatusLater: '稍后查询预订状态',
  tourDetailHeadingHighlights: '行程亮点',
  tourDetailHeadingOverview: '行程介绍',
  tourDetailHeadingItinerary: '详细行程安排',
  tourDetailHeadingIncluded: '费用包含',
  tourDetailHeadingExcluded: '费用不含',
  tourDetailHeadingBring: '建议携带物品',
  tourDetailHeadingFaq: '常见问题 (FAQ)',
  tourDetailDayLabel: (num) => `第 ${num} 天`,
  rateUnavailableBanner: (curr) => `当前无法获取 ${curr} 汇率，价格暂以基础货币 IDR 显示。`,
};

export function getBookingCopy(language: SupportedLanguage): BookingCopy {
  if (language === 'zh') return COPY_ZH;
  if (language === 'en') return COPY_EN;
  return COPY_ID;
}

export function formatBookingDate(isoDate: string, language: SupportedLanguage): string {
  const copy = getBookingCopy(language);
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || copy.notSelected;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayName = copy.weekdaysFull[dt.getUTCDay()];
  const monthName = copy.months[m - 1];
  if (language === 'zh') {
    return `${y}年${m}月${d}日 ${dayName}`;
  }
  return `${dayName}, ${d} ${monthName} ${y}`;
}
