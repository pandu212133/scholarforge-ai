export interface OfficialSourceEntry {
  id: string;
  name: string;
  domain: string;
  scope: 'india' | 'andhra_pradesh' | 'international';
  category: string;
  rssUrl?: string;
}

export const OFFICIAL_SOURCE_REGISTRY: OfficialSourceEntry[] = [
  { id: 'pib', name: 'Press Information Bureau (PIB)', domain: 'pib.gov.in', scope: 'india', category: 'Union Govt Releases', rssUrl: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3' },
  { id: 'india-gov', name: 'National Portal of India', domain: 'india.gov.in', scope: 'india', category: 'Govt Portal' },
  { id: 'prs', name: 'PRS Legislative Research', domain: 'prsindia.org', scope: 'india', category: 'Parliament Bills & Acts' },
  { id: 'indiacode', name: 'India Code', domain: 'indiacode.nic.in', scope: 'india', category: 'Central Acts' },
  { id: 'legislative', name: 'Legislative Department', domain: 'legislative.gov.in', scope: 'india', category: 'Constitution & Laws' },
  { id: 'egazette', name: 'Gazette of India', domain: 'egazette.gov.in', scope: 'india', category: 'Official Notifications' },
  { id: 'rbi', name: 'Reserve Bank of India (RBI)', domain: 'rbi.org.in', scope: 'india', category: 'Monetary & Banking', rssUrl: 'https://rbi.org.in/pressreleases_rss.xml' },
  { id: 'mospi', name: 'MoSPI / NSO', domain: 'mospi.gov.in', scope: 'india', category: 'Statistics & GDP' },
  { id: 'niti', name: 'NITI Aayog', domain: 'niti.gov.in', scope: 'india', category: 'Policy & SDG Indices' },
  { id: 'indiabudget', name: 'Union Budget & Economic Survey', domain: 'indiabudget.gov.in', scope: 'india', category: 'Fiscal & Macro' },
  { id: 'eci', name: 'Election Commission of India', domain: 'eci.gov.in', scope: 'india', category: 'Elections' },
  { id: 'cag', name: 'Comptroller & Auditor General', domain: 'cag.gov.in', scope: 'india', category: 'Audit & Public Finance' },
  { id: 'isro', name: 'ISRO', domain: 'isro.gov.in', scope: 'india', category: 'Space & Missions' },
  { id: 'moefcc', name: 'MoEFCC', domain: 'moef.gov.in', scope: 'india', category: 'Environment & Forests' },
  { id: 'fsi', name: 'Forest Survey of India', domain: 'fsi.nic.in', scope: 'india', category: 'Forest Cover' },
  { id: 'imd', name: 'India Meteorological Department', domain: 'mausam.imd.gov.in', scope: 'india', category: 'Climate & Monsoon' },
  { id: 'gsi', name: 'Geological Survey of India', domain: 'gsi.gov.in', scope: 'india', category: 'Minerals & Geology' },
  { id: 'ndma', name: 'NDMA', domain: 'ndma.gov.in', scope: 'india', category: 'Disaster Management' },
  { id: 'sci', name: 'Supreme Court of India', domain: 'sci.gov.in', scope: 'india', category: 'Constitutional Judgments' },
  { id: 'ap-gov', name: 'Andhra Pradesh Govt Portal', domain: 'ap.gov.in', scope: 'andhra_pradesh', category: 'AP State & Socio-Economic Survey' },
  { id: 'appsc', name: 'APPSC', domain: 'psc.ap.gov.in', scope: 'andhra_pradesh', category: 'APPSC Syllabus & Exams' },
  { id: 'un', name: 'United Nations', domain: 'un.org', scope: 'international', category: 'Global Governance' },
  { id: 'worldbank', name: 'World Bank', domain: 'worldbank.org', scope: 'international', category: 'Development Data' },
  { id: 'imf', name: 'International Monetary Fund', domain: 'imf.org', scope: 'international', category: 'Global Macro' },
  { id: 'who', name: 'World Health Organization', domain: 'who.int', scope: 'international', category: 'Public Health' },
  { id: 'fao', name: 'FAO', domain: 'fao.org', scope: 'international', category: 'Food & Agriculture' },
  { id: 'unep', name: 'UNEP', domain: 'unep.org', scope: 'international', category: 'Environment' },
  { id: 'ipcc', name: 'IPCC', domain: 'ipcc.ch', scope: 'international', category: 'Climate Assessment' },
  { id: 'ilo', name: 'ILO', domain: 'ilo.org', scope: 'international', category: 'Labour' },
  { id: 'wto', name: 'WTO', domain: 'wto.org', scope: 'international', category: 'Trade' },
  { id: 'unesco', name: 'UNESCO', domain: 'unesco.org', scope: 'international', category: 'Heritage & Education' },
  { id: 'iea', name: 'International Energy Agency', domain: 'iea.org', scope: 'international', category: 'Energy Transition' },
];
