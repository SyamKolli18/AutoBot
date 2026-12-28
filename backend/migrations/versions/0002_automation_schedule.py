"""Optional start and end time for each automation."""
from alembic import op
import sqlalchemy as sa

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

WORKSPACES = ("live", "sim")


def upgrade() -> None:
    for schema in WORKSPACES:
        for name in ("starts_at", "ends_at"):
            op.add_column("automations", sa.Column(name, sa.DateTime(timezone=True), nullable=True), schema=schema)
        op.create_check_constraint(op.f("ck_automations_schedule_order"), "automations", "ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at", schema=schema)


def downgrade() -> None:
    for schema in WORKSPACES:
        op.drop_constraint(op.f("ck_automations_schedule_order"), "automations", schema=schema)
        for name in ("ends_at", "starts_at"):
            op.drop_column("automations", name, schema=schema)
