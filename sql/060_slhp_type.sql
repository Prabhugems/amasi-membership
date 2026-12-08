-- 060: New "Safe Laparoscopic Hernia Programme" (SLHP) MOU application type.
-- Mirrors SLCP (slcp): AMASI-owned, uses the Article-family MOU template,
-- auto-creates an AMASI calendar event on approval. No zone requirement.
-- National Director / Assistant Director roles for Hernia are not seeded
-- here (no roster entry yet) — add rows to academic_event_role_assignments
-- and src/lib/mou/director-roles.ts when the Hernia director is confirmed.
insert into public.academic_event_types
  (id, label, owning_entity, requires_zone, approver_role, notify_roles, mou_template_key, active, default_event_routing)
select 'slhp', 'Safe Laparoscopic Hernia Programme (SLHP)', owning_entity, requires_zone, approver_role, notify_roles, 'slhp', true, 'amasi'
from public.academic_event_types where id = 'slcp'
on conflict (id) do nothing;
