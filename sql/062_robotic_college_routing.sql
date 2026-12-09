-- 062: Robotic Surgery Programme follows the FMAS (College of MAS) module:
-- owned by College of AMASI and routed to the college tenant
-- (collegeofmas.org.in) on approval. Reverses the AMASI-owned setup in 061.
update public.academic_event_types
set owning_entity = 'college_of_amasi', default_event_routing = 'college'
where id = 'robotic';
