// Projeto de mentira, com defeitos de propósito. Não copie nada daqui.
import { createClient } from '@supabase/supabase-js'

export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY!, // defeito: chave-secreta-no-navegador
)
