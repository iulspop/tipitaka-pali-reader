FROM python:3.12-slim
RUN pip install --no-cache-dir pyarrow==27.0.0
RUN pip install --no-cache-dir pyiceberg-core==0.6.0
RUN pip install --no-cache-dir 'pyiceberg[pyarrow]==0.10.0'
COPY cleanup.py /app/
CMD ["python","/app/cleanup.py"]
