-- 060: New "Safe Laparoscopic Hernia Programme" (SLHP) MOU application type.
-- Mirrors SLCP (slcp): AMASI-owned, uses the Article-family MOU template,
-- auto-creates an AMASI calendar event on approval. No zone requirement.
-- Also seeds the SLHP National Director (Hernia Consortium director),
-- Dr. Sameer Rege (members: AMASI 3021), FYI'd on every SLHP submission.
insert into public.academic_event_types
  (id, label, owning_entity, requires_zone, approver_role, notify_roles, mou_template_key, active, default_event_routing)
select 'slhp', 'Safe Laparoscopic Hernia Programme (SLHP)', owning_entity, requires_zone, approver_role, notify_roles, 'slhp', true, 'amasi'
from public.academic_event_types where id = 'slcp'
on conflict (id) do nothing;

insert into public.academic_event_role_assignments (role, name, email, phone, active_from)
select 'director_slhp', 'Dr. Sameer Rege', 'drsamrege@gmail.com', '9869178040', '2026-12-08'
where not exists (select 1 from public.academic_event_role_assignments where role = 'director_slhp' and active_to is null);
