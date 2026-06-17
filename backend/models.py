from sqlalchemy import Column, Integer, String, DateTime, Boolean
from sqlalchemy.sql import func
from database import Base


class LegoSet(Base):
    __tablename__ = "lego_sets"

    id = Column(Integer, primary_key=True, index=True)
    set_number = Column(String, nullable=False)
    name = Column(String, nullable=False)
    theme = Column(String, nullable=True)
    year = Column(Integer, nullable=True)
    piece_count = Column(Integer, nullable=True)
    minifig_count = Column(Integer, nullable=True)
    image_path = Column(String, nullable=True)
    image_url = Column(String, nullable=True)
    notes = Column(String, default="")
    quantity = Column(Integer, default=1, nullable=False, server_default="1")
    condition = Column(String, default="complete", nullable=False, server_default="'complete'")
    date_added = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    active = Column(Boolean, default=True, nullable=False, server_default="1")
    retired = Column(Boolean, nullable=True)
    exit_date = Column(String, nullable=True)
    wishlist = Column(Boolean, default=False, nullable=False, server_default="0")
    last_refreshed = Column(DateTime(timezone=True), nullable=True)
