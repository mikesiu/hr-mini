"""Records that a vacation-percent change was updated in Sage."""

from sqlalchemy import Column, Date, DateTime, Integer, Numeric, String, UniqueConstraint
from sqlalchemy.sql import func

from models.base import Base


class VacationSageAck(Base):
    __tablename__ = "vacation_sage_acks"
    __table_args__ = (
        UniqueConstraint(
            "employee_id",
            "kind",
            "effective_date",
            "percent",
            name="uq_vacation_sage_ack",
        ),
        {"extend_existing": True},
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    employee_id = Column(String(50), nullable=False, index=True)
    kind = Column(String(20), nullable=False)
    effective_date = Column(Date, nullable=False)
    percent = Column(Numeric(6, 3), nullable=False)
    acknowledged_at = Column(DateTime, server_default=func.now())
    acknowledged_by = Column(String(100))
