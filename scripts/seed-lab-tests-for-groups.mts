/**
 * Seed Specimen + Method catalogs (if empty) and 40 lab Tests per Test Group:
 * Clinical chemistry, Hematology, Immunology, Molecular diagnostics.
 *
 * Usage (repo root):
 *   npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./scripts/seed-lab-tests-for-groups.mts
 */
import { pool, query } from '../crm-bff/src/db/pool.ts'
import {
  createRecord,
  SYSTEM_RECORD_ACCESS,
} from '../crm-bff/src/adapters/records/facade.ts'

const ADMIN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const writeOpts = {
  access: SYSTEM_RECORD_ACCESS,
  actorUserId: ADMIN_ID,
}

type TestSeed = {
  code: string
  title: string
  specimenCode: string
  methodCode: string
  tatHours: number
  resultFormat: 'single_value' | 'multiple_values' | 'note' | 'multi_dimensional'
}

const SPECIMENS: Array<{
  code: string
  container_type: string
  storage_conditions: string
}> = [
  { code: 'SERUM', container_type: 'SST', storage_conditions: '2–8 °C' },
  { code: 'PLASMA', container_type: 'EDTA', storage_conditions: '2–8 °C' },
  { code: 'WB', container_type: 'EDTA', storage_conditions: 'Room temp' },
  { code: 'URINE', container_type: 'Sterile cup', storage_conditions: '2–8 °C' },
  { code: 'SWAB', container_type: 'Viral transport', storage_conditions: '2–8 °C' },
  { code: 'CSF', container_type: 'Sterile tube', storage_conditions: '2–8 °C' },
  { code: 'TISSUE', container_type: 'Formalin', storage_conditions: 'Room temp' },
]

const METHODS: Array<{ code: string; description: string }> = [
  { code: 'PHOTO', description: 'Photometry / colorimetry' },
  { code: 'IA', description: 'Immunoassay' },
  { code: 'ELISA', description: 'ELISA' },
  { code: 'CLIA', description: 'Chemiluminescence immunoassay' },
  { code: 'ISE', description: 'Ion-selective electrode' },
  { code: 'HPLC', description: 'High-performance liquid chromatography' },
  { code: 'ELEC', description: 'Electrophoresis' },
  { code: 'FLOW', description: 'Flow cytometry' },
  { code: 'MICRO', description: 'Automated hematology / microscopy' },
  { code: 'COAG', description: 'Coagulometry' },
  { code: 'PCR', description: 'Real-time PCR' },
  { code: 'NGS', description: 'Next-generation sequencing' },
  { code: 'HYB', description: 'Hybridization / FISH' },
  { code: 'SEQ', description: 'Sanger sequencing' },
]

const GROUP_TESTS: Record<string, TestSeed[]> = {
  'Clinical chemistry': [
    { code: 'CC-GLU', title: 'Glucose', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-HBA1C', title: 'Hemoglobin A1c', specimenCode: 'WB', methodCode: 'HPLC', tatHours: 8, resultFormat: 'single_value' },
    { code: 'CC-UREA', title: 'Urea', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-CREA', title: 'Creatinine', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-EGFR', title: 'eGFR', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-UA', title: 'Uric acid', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-NA', title: 'Sodium', specimenCode: 'SERUM', methodCode: 'ISE', tatHours: 2, resultFormat: 'single_value' },
    { code: 'CC-K', title: 'Potassium', specimenCode: 'SERUM', methodCode: 'ISE', tatHours: 2, resultFormat: 'single_value' },
    { code: 'CC-CL', title: 'Chloride', specimenCode: 'SERUM', methodCode: 'ISE', tatHours: 2, resultFormat: 'single_value' },
    { code: 'CC-HCO3', title: 'Bicarbonate', specimenCode: 'SERUM', methodCode: 'ISE', tatHours: 2, resultFormat: 'single_value' },
    { code: 'CC-CA', title: 'Calcium', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-MG', title: 'Magnesium', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-PO4', title: 'Phosphate', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-TP', title: 'Total protein', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-ALB', title: 'Albumin', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-BILT', title: 'Bilirubin total', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-BILD', title: 'Bilirubin direct', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-ALT', title: 'ALT (GPT)', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-AST', title: 'AST (GOT)', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-ALP', title: 'Alkaline phosphatase', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-GGT', title: 'GGT', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-LDH', title: 'LDH', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-CK', title: 'Creatine kinase', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-CKMB', title: 'CK-MB', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 6, resultFormat: 'single_value' },
    { code: 'CC-TROP', title: 'Troponin I', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 2, resultFormat: 'single_value' },
    { code: 'CC-BNP', title: 'BNP / NT-proBNP', specimenCode: 'PLASMA', methodCode: 'CLIA', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-CHOL', title: 'Cholesterol total', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 6, resultFormat: 'single_value' },
    { code: 'CC-HDL', title: 'HDL cholesterol', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 6, resultFormat: 'single_value' },
    { code: 'CC-LDL', title: 'LDL cholesterol', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 6, resultFormat: 'single_value' },
    { code: 'CC-TRIG', title: 'Triglycerides', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 6, resultFormat: 'single_value' },
    { code: 'CC-AMY', title: 'Amylase', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-LIP', title: 'Lipase', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-CRP', title: 'CRP', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 4, resultFormat: 'single_value' },
    { code: 'CC-FE', title: 'Iron', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 6, resultFormat: 'single_value' },
    { code: 'CC-FERR', title: 'Ferritin', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 8, resultFormat: 'single_value' },
    { code: 'CC-TIBC', title: 'TIBC', specimenCode: 'SERUM', methodCode: 'PHOTO', tatHours: 6, resultFormat: 'single_value' },
    { code: 'CC-TSH', title: 'TSH', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 8, resultFormat: 'single_value' },
    { code: 'CC-FT4', title: 'Free T4', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 8, resultFormat: 'single_value' },
    { code: 'CC-FT3', title: 'Free T3', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 8, resultFormat: 'single_value' },
    { code: 'CC-CORT', title: 'Cortisol', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 12, resultFormat: 'single_value' },
  ],
  Hematology: [
    { code: 'HE-CBC', title: 'Complete blood count', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'multiple_values' },
    { code: 'HE-HGB', title: 'Hemoglobin', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-HCT', title: 'Hematocrit', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-RBC', title: 'Red blood cell count', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-WBC', title: 'White blood cell count', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-PLT', title: 'Platelet count', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-MCV', title: 'Mean corpuscular volume', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-MCH', title: 'Mean corpuscular hemoglobin', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-MCHC', title: 'MCHC', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-RDW', title: 'Red cell distribution width', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-DIFF', title: 'Differential count', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 4, resultFormat: 'multiple_values' },
    { code: 'HE-RET', title: 'Reticulocyte count', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'HE-ESR', title: 'ESR', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'HE-PT', title: 'Prothrombin time (PT/INR)', specimenCode: 'PLASMA', methodCode: 'COAG', tatHours: 2, resultFormat: 'multiple_values' },
    { code: 'HE-APTT', title: 'APTT', specimenCode: 'PLASMA', methodCode: 'COAG', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-FIB', title: 'Fibrinogen', specimenCode: 'PLASMA', methodCode: 'COAG', tatHours: 4, resultFormat: 'single_value' },
    { code: 'HE-DDIM', title: 'D-dimer', specimenCode: 'PLASMA', methodCode: 'IA', tatHours: 4, resultFormat: 'single_value' },
    { code: 'HE-BT', title: 'Bleeding time', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 2, resultFormat: 'single_value' },
    { code: 'HE-ABO', title: 'ABO blood group', specimenCode: 'WB', methodCode: 'IA', tatHours: 4, resultFormat: 'single_value' },
    { code: 'HE-RH', title: 'Rh (D) typing', specimenCode: 'WB', methodCode: 'IA', tatHours: 4, resultFormat: 'single_value' },
    { code: 'HE-ABSCR', title: 'Antibody screen', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 8, resultFormat: 'note' },
    { code: 'HE-DAT', title: 'Direct antiglobulin test', specimenCode: 'WB', methodCode: 'IA', tatHours: 6, resultFormat: 'single_value' },
    { code: 'HE-IAT', title: 'Indirect antiglobulin test', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 6, resultFormat: 'single_value' },
    { code: 'HE-G6PD', title: 'G6PD activity', specimenCode: 'WB', methodCode: 'PHOTO', tatHours: 24, resultFormat: 'single_value' },
    { code: 'HE-SICK', title: 'Sickle cell screen', specimenCode: 'WB', methodCode: 'PHOTO', tatHours: 12, resultFormat: 'single_value' },
    { code: 'HE-HBEL', title: 'Hemoglobin electrophoresis', specimenCode: 'WB', methodCode: 'ELEC', tatHours: 48, resultFormat: 'multiple_values' },
    { code: 'HE-OSM', title: 'Osmotic fragility', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 24, resultFormat: 'multiple_values' },
    { code: 'HE-BONE', title: 'Bone marrow smear review', specimenCode: 'TISSUE', methodCode: 'MICRO', tatHours: 48, resultFormat: 'note' },
    { code: 'HE-FLOW', title: 'Leukemia / lymphoma panel', specimenCode: 'WB', methodCode: 'FLOW', tatHours: 48, resultFormat: 'multi_dimensional' },
    { code: 'HE-CD4', title: 'CD4 count', specimenCode: 'WB', methodCode: 'FLOW', tatHours: 24, resultFormat: 'single_value' },
    { code: 'HE-MAL', title: 'Malaria smear', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 4, resultFormat: 'note' },
    { code: 'HE-BF', title: 'Peripheral blood film', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 4, resultFormat: 'note' },
    { code: 'HE-RETI', title: 'Reticulocyte hemoglobin', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'HE-IPF', title: 'Immature platelet fraction', specimenCode: 'WB', methodCode: 'MICRO', tatHours: 4, resultFormat: 'single_value' },
    { code: 'HE-VWFACT', title: 'von Willebrand factor antigen', specimenCode: 'PLASMA', methodCode: 'IA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'HE-AT3', title: 'Antithrombin III', specimenCode: 'PLASMA', methodCode: 'IA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'HE-PROT', title: 'Protein C / S panel', specimenCode: 'PLASMA', methodCode: 'IA', tatHours: 48, resultFormat: 'multiple_values' },
    { code: 'HE-FACT8', title: 'Factor VIII activity', specimenCode: 'PLASMA', methodCode: 'COAG', tatHours: 48, resultFormat: 'single_value' },
    { code: 'HE-FACT9', title: 'Factor IX activity', specimenCode: 'PLASMA', methodCode: 'COAG', tatHours: 48, resultFormat: 'single_value' },
    { code: 'HE-LAC', title: 'Lupus anticoagulant', specimenCode: 'PLASMA', methodCode: 'COAG', tatHours: 48, resultFormat: 'multiple_values' },
  ],
  Immunology: [
    { code: 'IM-ANA', title: 'ANA (IFA)', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 48, resultFormat: 'multiple_values' },
    { code: 'IM-ANAE', title: 'ANA ELISA screen', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 24, resultFormat: 'single_value' },
    { code: 'IM-DNA', title: 'Anti-dsDNA', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-ENA', title: 'ENA panel', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'multiple_values' },
    { code: 'IM-SSA', title: 'Anti-SSA (Ro)', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-SSB', title: 'Anti-SSB (La)', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-SM', title: 'Anti-Sm', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-RNP', title: 'Anti-RNP', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-SCL70', title: 'Anti-Scl-70', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-JO1', title: 'Anti-Jo-1', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-CCP', title: 'Anti-CCP', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 24, resultFormat: 'single_value' },
    { code: 'IM-RF', title: 'Rheumatoid factor', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-ANCA', title: 'ANCA (c/p)', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 48, resultFormat: 'multiple_values' },
    { code: 'IM-MPO', title: 'Anti-MPO', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-PR3', title: 'Anti-PR3', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-GBM', title: 'Anti-GBM', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'single_value' },
    { code: 'IM-C3', title: 'Complement C3', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-C4', title: 'Complement C4', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-IGG', title: 'Immunoglobulin G', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-IGA', title: 'Immunoglobulin A', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-IGM', title: 'Immunoglobulin M', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-IGE', title: 'Total IgE', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 24, resultFormat: 'single_value' },
    { code: 'IM-SPE', title: 'Serum protein electrophoresis', specimenCode: 'SERUM', methodCode: 'ELEC', tatHours: 48, resultFormat: 'multiple_values' },
    { code: 'IM-IFE', title: 'Immunofixation', specimenCode: 'SERUM', methodCode: 'ELEC', tatHours: 72, resultFormat: 'note' },
    { code: 'IM-FLC', title: 'Free light chains', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 24, resultFormat: 'multiple_values' },
    { code: 'IM-ASO', title: 'ASO titer', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 24, resultFormat: 'single_value' },
    { code: 'IM-CRP-HS', title: 'High-sensitivity CRP', specimenCode: 'SERUM', methodCode: 'IA', tatHours: 8, resultFormat: 'single_value' },
    { code: 'IM-HBSAG', title: 'HBsAg', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-AHBC', title: 'Anti-HBc total', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-AHBS', title: 'Anti-HBs', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-HCV', title: 'Anti-HCV', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-HIV', title: 'HIV Ag/Ab combo', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 12, resultFormat: 'single_value' },
    { code: 'IM-RUB', title: 'Rubella IgG', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 24, resultFormat: 'single_value' },
    { code: 'IM-CMV', title: 'CMV IgG/IgM', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 24, resultFormat: 'multiple_values' },
    { code: 'IM-EBV', title: 'EBV serology panel', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 24, resultFormat: 'multiple_values' },
    { code: 'IM-TPO', title: 'Anti-TPO', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 24, resultFormat: 'single_value' },
    { code: 'IM-TGAB', title: 'Anti-thyroglobulin', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 24, resultFormat: 'single_value' },
    { code: 'IM-CELI', title: 'Celiac panel (tTG IgA)', specimenCode: 'SERUM', methodCode: 'ELISA', tatHours: 48, resultFormat: 'multiple_values' },
    { code: 'IM-ALLER', title: 'Allergy specific IgE panel', specimenCode: 'SERUM', methodCode: 'CLIA', tatHours: 72, resultFormat: 'multi_dimensional' },
    { code: 'IM-HLA-B27', title: 'HLA-B27', specimenCode: 'WB', methodCode: 'FLOW', tatHours: 72, resultFormat: 'single_value' },
  ],
  'Molecular diagnostics': [
    { code: 'MD-COV', title: 'SARS-CoV-2 RNA PCR', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 12, resultFormat: 'single_value' },
    { code: 'MD-FLU', title: 'Influenza A/B RNA', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 12, resultFormat: 'multiple_values' },
    { code: 'MD-RSV', title: 'RSV RNA', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 12, resultFormat: 'single_value' },
    { code: 'MD-RP', title: 'Respiratory pathogen panel', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 24, resultFormat: 'multi_dimensional' },
    { code: 'MD-MTB', title: 'MTB/RIF PCR', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 24, resultFormat: 'multiple_values' },
    { code: 'MD-CTNG', title: 'Chlamydia / Gonorrhea NAA', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 24, resultFormat: 'multiple_values' },
    { code: 'MD-HPV', title: 'HPV high-risk DNA', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 48, resultFormat: 'multiple_values' },
    { code: 'MD-HSV', title: 'HSV-1/2 PCR', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 24, resultFormat: 'multiple_values' },
    { code: 'MD-VZV', title: 'VZV PCR', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 24, resultFormat: 'single_value' },
    { code: 'MD-CMVQL', title: 'CMV viral load', specimenCode: 'PLASMA', methodCode: 'PCR', tatHours: 48, resultFormat: 'single_value' },
    { code: 'MD-EBVQL', title: 'EBV viral load', specimenCode: 'PLASMA', methodCode: 'PCR', tatHours: 48, resultFormat: 'single_value' },
    { code: 'MD-BKV', title: 'BK virus PCR', specimenCode: 'PLASMA', methodCode: 'PCR', tatHours: 48, resultFormat: 'single_value' },
    { code: 'MD-HCVQL', title: 'HCV RNA viral load', specimenCode: 'PLASMA', methodCode: 'PCR', tatHours: 72, resultFormat: 'single_value' },
    { code: 'MD-HBVQL', title: 'HBV DNA viral load', specimenCode: 'PLASMA', methodCode: 'PCR', tatHours: 72, resultFormat: 'single_value' },
    { code: 'MD-HIVQL', title: 'HIV-1 RNA viral load', specimenCode: 'PLASMA', methodCode: 'PCR', tatHours: 72, resultFormat: 'single_value' },
    { code: 'MD-HCVGT', title: 'HCV genotype', specimenCode: 'PLASMA', methodCode: 'PCR', tatHours: 96, resultFormat: 'single_value' },
    { code: 'MD-MRSA', title: 'MRSA PCR', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 12, resultFormat: 'single_value' },
    { code: 'MD-CDIFF', title: 'C. difficile toxin gene PCR', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 12, resultFormat: 'single_value' },
    { code: 'MD-GI', title: 'GI pathogen panel', specimenCode: 'SWAB', methodCode: 'PCR', tatHours: 24, resultFormat: 'multi_dimensional' },
    { code: 'MD-BCRABL', title: 'BCR-ABL1 quantitative', specimenCode: 'WB', methodCode: 'PCR', tatHours: 96, resultFormat: 'single_value' },
    { code: 'MD-JAK2', title: 'JAK2 V617F', specimenCode: 'WB', methodCode: 'PCR', tatHours: 96, resultFormat: 'single_value' },
    { code: 'MD-MTHFR', title: 'MTHFR mutation', specimenCode: 'WB', methodCode: 'PCR', tatHours: 96, resultFormat: 'multiple_values' },
    { code: 'MD-FACT5', title: 'Factor V Leiden', specimenCode: 'WB', methodCode: 'PCR', tatHours: 96, resultFormat: 'single_value' },
    { code: 'MD-PROTG', title: 'Prothrombin G20210A', specimenCode: 'WB', methodCode: 'PCR', tatHours: 96, resultFormat: 'single_value' },
    { code: 'MD-EGFR', title: 'EGFR mutation panel', specimenCode: 'TISSUE', methodCode: 'PCR', tatHours: 120, resultFormat: 'multiple_values' },
    { code: 'MD-KRAS', title: 'KRAS mutation', specimenCode: 'TISSUE', methodCode: 'PCR', tatHours: 120, resultFormat: 'single_value' },
    { code: 'MD-BRAF', title: 'BRAF V600', specimenCode: 'TISSUE', methodCode: 'PCR', tatHours: 120, resultFormat: 'single_value' },
    { code: 'MD-HER2', title: 'HER2 FISH', specimenCode: 'TISSUE', methodCode: 'HYB', tatHours: 120, resultFormat: 'single_value' },
    { code: 'MD-ALK', title: 'ALK rearrangement FISH', specimenCode: 'TISSUE', methodCode: 'HYB', tatHours: 120, resultFormat: 'single_value' },
    { code: 'MD-NGSPAN', title: 'Solid tumor NGS panel', specimenCode: 'TISSUE', methodCode: 'NGS', tatHours: 240, resultFormat: 'multi_dimensional' },
    { code: 'MD-BRCA', title: 'BRCA1/2 sequencing', specimenCode: 'WB', methodCode: 'SEQ', tatHours: 240, resultFormat: 'note' },
    { code: 'MD-CFTR', title: 'CFTR common mutations', specimenCode: 'WB', methodCode: 'PCR', tatHours: 120, resultFormat: 'multiple_values' },
    { code: 'MD-HLA', title: 'HLA typing (molecular)', specimenCode: 'WB', methodCode: 'PCR', tatHours: 120, resultFormat: 'multiple_values' },
    { code: 'MD-PHARM', title: 'Pharmacogenetics panel', specimenCode: 'WB', methodCode: 'PCR', tatHours: 120, resultFormat: 'multi_dimensional' },
    { code: 'MD-MSI', title: 'MSI / MMR molecular', specimenCode: 'TISSUE', methodCode: 'PCR', tatHours: 120, resultFormat: 'multiple_values' },
    { code: 'MD-PDL1', title: 'PD-L1 companion molecular', specimenCode: 'TISSUE', methodCode: 'PCR', tatHours: 120, resultFormat: 'single_value' },
    { code: 'MD-LIQ', title: 'Liquid biopsy NGS', specimenCode: 'PLASMA', methodCode: 'NGS', tatHours: 240, resultFormat: 'multi_dimensional' },
    { code: 'MD-16S', title: '16S rRNA sequencing', specimenCode: 'CSF', methodCode: 'SEQ', tatHours: 120, resultFormat: 'note' },
    { code: 'MD-FUNG', title: 'Fungal PCR panel', specimenCode: 'CSF', methodCode: 'PCR', tatHours: 48, resultFormat: 'multiple_values' },
    { code: 'MD-VIRMEN', title: 'Viral meningitis panel', specimenCode: 'CSF', methodCode: 'PCR', tatHours: 24, resultFormat: 'multi_dimensional' },
  ],
}

async function resolveDefaultLocationId(): Promise<string> {
  const preferred = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_locations
     WHERE lower(name) = 'default' AND is_active = true
     LIMIT 1`,
  )
  if (preferred[0]?.id) return preferred[0].id
  const any = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_locations
     WHERE is_active = true
     ORDER BY name
     LIMIT 1`,
  )
  if (!any[0]?.id) throw new Error('No active location found')
  return any[0].id
}

async function ensureByCode(
  entity: 'specimen' | 'method',
  code: string,
  payload: Record<string, unknown>,
  locationId: string,
): Promise<string> {
  const existing = await query<{ id: string }>(
    `SELECT record_id::text AS id
     FROM crm_schema.${entity}
     WHERE COALESCE(is_deleted, false) = false
       AND lower(code) = lower($1)
     LIMIT 1`,
    [code],
  )
  if (existing[0]?.id) return existing[0].id

  const created = await createRecord(
    entity,
    {
      ...payload,
      code,
      is_active: true,
      location_id: locationId,
    },
    ['id', 'code', 'name'],
    writeOpts,
  )
  const id = created.id == null ? null : String(created.id)
  if (!id) throw new Error(`Failed to create ${entity} ${code}`)
  return id
}

async function main(): Promise<void> {
  const locationId = await resolveDefaultLocationId()
  console.log(`Using location ${locationId}`)

  const specimenIds = new Map<string, string>()
  for (const row of SPECIMENS) {
    const id = await ensureByCode(
      'specimen',
      row.code,
      {
        container_type: row.container_type,
        storage_conditions: row.storage_conditions,
      },
      locationId,
    )
    specimenIds.set(row.code, id)
  }
  console.log(`Specimens ready: ${[...specimenIds.keys()].join(', ')}`)

  const methodIds = new Map<string, string>()
  for (const row of METHODS) {
    const id = await ensureByCode(
      'method',
      row.code,
      {
        description: row.description,
        active: true,
        validation_status: 'validated',
      },
      locationId,
    )
    methodIds.set(row.code, id)
  }
  console.log(`Methods ready: ${[...methodIds.keys()].join(', ')}`)

  const groups = await query<{ id: string; name: string }>(
    `SELECT record_id::text AS id, name
     FROM crm_schema.test_group
     WHERE COALESCE(is_deleted, false) = false
     ORDER BY name`,
  )
  const groupByName = new Map(groups.map((g) => [g.name, g.id]))

  let createdCount = 0
  let skippedCount = 0

  for (const [groupName, tests] of Object.entries(GROUP_TESTS)) {
    const groupId = groupByName.get(groupName)
    if (!groupId) {
      console.warn(`Skipping missing group: ${groupName}`)
      continue
    }
    console.log(`\n${groupName}: seeding ${tests.length} tests`)
    for (const test of tests) {
      const existing = await query<{ id: string }>(
        `SELECT record_id::text AS id
         FROM crm_schema.test
         WHERE COALESCE(is_deleted, false) = false
           AND lower(code) = lower($1)
         LIMIT 1`,
        [test.code],
      )
      if (existing[0]?.id) {
        skippedCount += 1
        continue
      }

      const specimenId = specimenIds.get(test.specimenCode)
      const methodId = methodIds.get(test.methodCode)
      if (!specimenId || !methodId) {
        throw new Error(
          `Missing specimen/method for ${test.code}: ${test.specimenCode}/${test.methodCode}`,
        )
      }

      await createRecord(
        'test',
        {
          code: test.code,
          description: test.title,
          tat_hours: test.tatHours,
          result_format: test.resultFormat,
          specimen_id: specimenId,
          method_id: methodId,
          test_group_id: groupId,
          is_active: true,
          location_id: locationId,
        },
        ['id', 'code', 'name', 'test_group_id'],
        writeOpts,
      )
      createdCount += 1
    }
  }

  const counts = await query<{ group_name: string; n: number }>(
    `SELECT tg.name AS group_name, COUNT(t.record_id)::int AS n
     FROM crm_schema.test_group tg
     LEFT JOIN crm_schema.test t
       ON t.test_group_id = tg.record_id
      AND COALESCE(t.is_deleted, false) = false
     WHERE COALESCE(tg.is_deleted, false) = false
     GROUP BY tg.name
     ORDER BY tg.name`,
  )
  console.log('\nCreated', createdCount, 'Skipped existing', skippedCount)
  console.log('Counts by group:', counts)
}

try {
  await main()
} finally {
  await pool.end()
}
