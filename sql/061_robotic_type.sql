-- 061: New "Robotic Surgery Programme" MOU application type, led by the
-- Robotic Consortium leader Dr. O. V. Sudheer (National Consortia roster
-- 2026-28). Mirrors SLHP (060): AMASI-owned, Article-family MOU template,
-- auto-creates an AMASI calendar event on approval, no zone requirement.
insert into public.academic_event_types
  (id, label, owning_entity, requires_zone, approver_role, notify_roles, mou_template_key, active, default_event_routing)
select 'robotic', 'Robotic Surgery Programme', owning_entity, requires_zone, approver_role, notify_roles, 'robotic', true, 'amasi'
from public.academic_event_types where id = 'slcp'
on conflict (id) do nothing;

insert into public.academic_event_role_assignments (role, name, email, phone, active_from)
select 'director_robotic', 'Dr. O. V. Sudheer', 'ovsudheer@yahoo.com', '9447129111', '2026-12-08'
where not exists (select 1 from public.academic_event_role_assignments where role = 'director_robotic' and active_to is null);
